/**
 * Create, read, update, delete and restore for any table of user-owned,
 * soft-deleted records, given how a record maps to a row. Every operation is
 * scoped to one user.
 */
import { and, asc, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Database } from "../client";
import { idConflict, notFound } from "../errors";

/** A table whose rows belong to one user and are soft-deleted. */
export type OwnedTable = PgTable & {
  id: AnyPgColumn;
  userId: AnyPgColumn;
  createdAt: AnyPgColumn;
  deletedAt: AnyPgColumn;
  position?: AnyPgColumn;
};

export interface RecordMapping<TTable extends OwnedTable, TRecord extends { id: string }> {
  /** What the record is called in error messages. */
  noun: string;
  table: TTable;
  toRow(record: TRecord, userId: string): TTable["$inferInsert"];
  fromRow(row: TTable["$inferSelect"]): TRecord;
  orderBy(table: TTable): (AnyPgColumn | SQL)[];
  /** Narrows the table when two record types share it, as cash accounts and cards do. */
  scope?(table: TTable): SQL;
}

export interface RecordRepository<TRecord extends { id: string }> {
  list(userId: string): Promise<TRecord[]>;
  get(userId: string, id: string): Promise<TRecord | undefined>;
  /** Creates the record. A retry with the same id returns the stored record unchanged (Article 3). */
  create(userId: string, record: TRecord, options?: { position?: number }): Promise<TRecord>;
  /** Creates records in batches. Ids that already exist for this user are skipped. */
  createMany(userId: string, records: readonly TRecord[], options?: { firstPosition?: number }): Promise<void>;
  /** Applies `patch` to the live record. When two devices edit it, the later write wins (Article 7). */
  update(userId: string, id: string, patch: Partial<Omit<TRecord, "id">>): Promise<TRecord>;
  /** Soft-deletes the record, so other devices learn about it when they sync. */
  delete(userId: string, id: string): Promise<void>;
  /** Undoes a delete. Restoring a live record returns it unchanged. */
  restore(userId: string, id: string): Promise<TRecord>;
}

/** List order for records the user arranges: position, then creation. */
export const byPosition = (t: OwnedTable): SQL[] => [asc(t.position ?? t.createdAt), asc(t.createdAt), asc(t.id)];

const BATCH = 500;

export function withoutKeys(values: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(Object.entries(values).filter(([key]) => !keys.includes(key)));
}

export function recordRepository<TTable extends OwnedTable, TRecord extends { id: string }>(
  db: Database,
  m: RecordMapping<TTable, TRecord>,
): RecordRepository<TRecord> {
  // Drizzle's generics don't follow a table passed in as a type parameter, so
  // queries run on the base type and rows are typed again by `fromRow`.
  const t = m.table as OwnedTable;
  const scope = m.scope?.(m.table);
  const fromRow = (row: unknown) => m.fromRow(row as TTable["$inferSelect"]);
  const ownedBy = (userId: string) => and(eq(t.userId, userId), scope);
  const liveFor = (userId: string) => and(ownedBy(userId), isNull(t.deletedAt));
  const nextPosition = (userId: string, offset = 0) =>
    sql`(select coalesce(max(${t.position}), -1) + 1 + ${offset} from ${t} where ${t.userId} = ${userId})`;

  function row(record: TRecord, userId: string, position: number | SQL | undefined) {
    const values: Record<string, unknown> = { ...m.toRow(record, userId) };
    if (t.position) values.position = position ?? nextPosition(userId);
    return values;
  }

  async function assertOwned(userId: string, ids: string[]) {
    const mine = await db.select({ id: t.id }).from(t).where(and(ownedBy(userId), inArray(t.id, ids)));
    const found = new Set(mine.map((r) => r.id as string));
    const taken = ids.find((id) => !found.has(id));
    if (taken) throw idConflict(m.noun, taken);
  }

  return {
    async list(userId) {
      const rows = await db
        .select()
        .from(t)
        .where(liveFor(userId))
        .orderBy(...(m.orderBy(m.table) as SQL[]));
      return rows.map(fromRow);
    },

    async get(userId, id) {
      const [found] = await db
        .select()
        .from(t)
        .where(and(liveFor(userId), eq(t.id, id)))
        .limit(1);
      return found ? fromRow(found) : undefined;
    },

    async create(userId, record, options = {}) {
      const [inserted] = await db
        .insert(t)
        .values(row(record, userId, options.position) as never)
        .onConflictDoNothing({ target: t.id })
        .returning();
      if (inserted) return fromRow(inserted);
      const [existing] = await db
        .select()
        .from(t)
        .where(and(ownedBy(userId), eq(t.id, record.id)))
        .limit(1);
      if (!existing) throw idConflict(m.noun, record.id);
      return fromRow(existing);
    },

    async createMany(userId, records, options = {}) {
      for (let start = 0; start < records.length; start += BATCH) {
        const batch = records.slice(start, start + BATCH);
        const values = batch.map((record, i) =>
          row(record, userId, options.firstPosition === undefined ? nextPosition(userId, start + i) : options.firstPosition + start + i),
        );
        await db
          .insert(t)
          .values(values as never)
          .onConflictDoNothing({ target: t.id });
        await assertOwned(
          userId,
          batch.map((r) => r.id),
        );
      }
    },

    async update(userId, id, patch) {
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(t)
          .where(and(liveFor(userId), eq(t.id, id)))
          .limit(1)
          .for("update");
        if (!current) throw notFound(m.noun, id);
        const next = { ...fromRow(current), ...patch, id } as TRecord;
        const values = withoutKeys(m.toRow(next, userId) as Record<string, unknown>, ["id", "userId"]);
        const [updated] = await tx
          .update(t)
          .set(values as never)
          .where(and(eq(t.userId, userId), eq(t.id, id)))
          .returning();
        return fromRow(updated);
      });
    },

    async delete(userId, id) {
      const deleted = await db
        .update(t)
        .set({ deletedAt: sql`now()` } as never)
        .where(and(liveFor(userId), eq(t.id, id)))
        .returning({ id: t.id });
      if (!deleted.length) throw notFound(m.noun, id);
    },

    async restore(userId, id) {
      const [restored] = await db
        .update(t)
        .set({ deletedAt: null } as never)
        .where(and(ownedBy(userId), eq(t.id, id), isNotNull(t.deletedAt)))
        .returning();
      if (restored) return fromRow(restored);
      const [current] = await db
        .select()
        .from(t)
        .where(and(liveFor(userId), eq(t.id, id)))
        .limit(1);
      if (!current) throw notFound(m.noun, id);
      return fromRow(current);
    },
  };
}
