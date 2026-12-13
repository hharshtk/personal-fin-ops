/**
 * Statement imports: the uploaded file, the plan the import agent and the
 * user work out, and what a commit added (`@myfinancespace/core/imports`).
 * Committing and undoing span several tables; the service runs them inside
 * one database transaction (`inTransaction`).
 */
import { and, desc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { ImportDetail, ImportFile, ImportPlan, ImportSummary } from "@myfinancespace/core/imports";
import type { Database } from "../client";
import { StorageError, idConflict, notFound } from "../errors";
import { categories, ledgerAccounts, statementImports, transactions, type ImportCreated } from "../schema";
import type { Page } from "./ledger";

const NOUN = "import";
type Row = typeof statementImports.$inferSelect;

/** An import as stored, with what its commit added. */
export interface StoredImport extends ImportDetail {
  created?: ImportCreated;
  deleted: boolean;
}

const summaryColumns = {
  id: statementImports.id,
  fileName: statementImports.fileName,
  format: statementImports.format,
  status: statementImports.status,
  rowCount: statementImports.rowCount,
  readByModel: statementImports.readByModel,
  transactionCount: statementImports.transactionCount,
  createdAt: statementImports.createdAt,
  committedAt: statementImports.committedAt,
};

function summary(r: Pick<Row, keyof typeof summaryColumns>): ImportSummary {
  return {
    id: r.id,
    fileName: r.fileName,
    format: r.format,
    status: r.status,
    rowCount: r.rowCount,
    createdAt: r.createdAt.toISOString(),
    ...(r.readByModel && { readByModel: true }),
    ...(r.committedAt && { committedAt: r.committedAt.toISOString() }),
    ...(r.transactionCount !== null && { transactionCount: r.transactionCount }),
  };
}

function stored(r: Row): StoredImport {
  return { ...summary(r), file: r.file, plan: r.plan, ...(r.created && { created: r.created }), deleted: r.deletedAt !== null };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function importRepository(db: Database) {
  const t = statementImports;
  const mine = (userId: string, id: string) => and(eq(t.userId, userId), eq(t.id, id));

  return {
    /** Stores a new draft. A retry with the same id returns the stored import unchanged (Article 3). */
    async create(userId: string, input: { id: string; file: ImportFile; plan: ImportPlan; rowCount: number }): Promise<StoredImport> {
      const [row] = await db
        .insert(t)
        .values({
          id: input.id,
          userId,
          fileName: input.file.fileName,
          format: input.file.format,
          file: input.file,
          rowCount: input.rowCount,
          readByModel: Boolean(input.file.readByModel),
          plan: input.plan,
        })
        .onConflictDoNothing({ target: t.id })
        .returning();
      if (row) return stored(row);
      const [existing] = await db.select().from(t).where(mine(userId, input.id)).limit(1);
      if (!existing) throw idConflict(NOUN, input.id);
      return stored(existing);
    },

    /** The import, deleted or not, or undefined when this user has none with that id. */
    async get(userId: string, id: string): Promise<StoredImport | undefined> {
      const [row] = await db.select().from(t).where(mine(userId, id)).limit(1);
      return row ? stored(row) : undefined;
    },

    /** Live imports, newest first, without their files. */
    async list(userId: string, query: { cursor?: string; limit?: number } = {}): Promise<Page<ImportSummary>> {
      const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 25)));
      if (query.cursor !== undefined && !UUID.test(query.cursor)) throw new StorageError("invalid_cursor", "That page cursor is not valid");
      const rows = await db
        .select(summaryColumns)
        .from(t)
        .where(and(eq(t.userId, userId), isNull(t.deletedAt), query.cursor ? lt(t.id, query.cursor) : undefined))
        .orderBy(desc(t.id))
        .limit(limit + 1);
      const items = rows.slice(0, limit).map(summary);
      return rows.length > limit ? { items, nextCursor: items[items.length - 1].id } : { items };
    },

    /** Replaces a live draft's plan. A committed import keeps the plan it was committed with. */
    async savePlan(userId: string, id: string, plan: ImportPlan): Promise<void> {
      const updated = await db
        .update(t)
        .set({ plan })
        .where(and(mine(userId, id), isNull(t.deletedAt), eq(t.status, "draft")))
        .returning({ id: t.id });
      if (!updated.length) throw notFound(`draft ${NOUN}`, id);
    },

    /** Marks a draft committed, with the plan it was committed with and what it added. */
    async markCommitted(userId: string, id: string, result: { plan: ImportPlan; created: ImportCreated; transactionCount: number }): Promise<StoredImport> {
      const [row] = await db
        .update(t)
        .set({ status: "committed", plan: result.plan, created: result.created, transactionCount: result.transactionCount, committedAt: sql`now()` })
        .where(and(mine(userId, id), isNull(t.deletedAt), eq(t.status, "draft")))
        .returning();
      if (!row) throw notFound(`draft ${NOUN}`, id);
      return stored(row);
    },

    /**
     * Soft-deletes the import and every transaction it added, and the
     * accounts and categories in `alsoDelete`: those it created that nothing
     * else uses any more. The caller works those out with the core's
     * `deleteBlocker`.
     */
    async remove(userId: string, id: string, alsoDelete: ImportCreated = { accounts: [], categories: [] }): Promise<void> {
      const gone = await db
        .update(t)
        .set({ deletedAt: sql`now()` })
        .where(and(mine(userId, id), isNull(t.deletedAt)))
        .returning({ id: t.id });
      if (!gone.length) throw notFound(NOUN, id);
      await db
        .update(transactions)
        .set({ deletedAt: sql`now()` })
        .where(and(eq(transactions.userId, userId), eq(transactions.importId, id), isNull(transactions.deletedAt)));
      if (alsoDelete.accounts.length) {
        await db
          .update(ledgerAccounts)
          .set({ deletedAt: sql`now()` })
          .where(and(eq(ledgerAccounts.userId, userId), inArray(ledgerAccounts.id, alsoDelete.accounts), isNull(ledgerAccounts.deletedAt)));
      }
      if (alsoDelete.categories.length) {
        await db
          .update(categories)
          .set({ deletedAt: sql`now()` })
          .where(and(eq(categories.userId, userId), inArray(categories.id, alsoDelete.categories), isNull(categories.deletedAt)));
      }
    },

    /** Undoes `remove`: the import, its transactions, and the accounts and categories it created come back. */
    async restore(userId: string, id: string): Promise<StoredImport> {
      const [row] = await db
        .update(t)
        .set({ deletedAt: null })
        .where(and(mine(userId, id), isNotNull(t.deletedAt)))
        .returning();
      const current = row ?? (await db.select().from(t).where(and(mine(userId, id), isNull(t.deletedAt))).limit(1))[0];
      if (!current) throw notFound(NOUN, id);
      if (!row) return stored(current);
      const created = current.created ?? { accounts: [], categories: [] };
      // Accounts and categories first, so the transactions that point at them are live again together.
      if (created.accounts.length) {
        await db.update(ledgerAccounts).set({ deletedAt: null }).where(and(eq(ledgerAccounts.userId, userId), inArray(ledgerAccounts.id, created.accounts)));
      }
      if (created.categories.length) {
        await db.update(categories).set({ deletedAt: null }).where(and(eq(categories.userId, userId), inArray(categories.id, created.categories)));
      }
      await db.update(transactions).set({ deletedAt: null }).where(and(eq(transactions.userId, userId), eq(transactions.importId, id)));
      return stored(current);
    },

    /** Ids of the live transactions an import added. */
    async transactionIds(userId: string, id: string): Promise<string[]> {
      const rows = await db
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.userId, userId), eq(transactions.importId, id), isNull(transactions.deletedAt)));
      return rows.map((r) => r.id);
    },
  };
}

export type ImportRepository = ReturnType<typeof importRepository>;
