/**
 * Goals and the amounts earmarked for them. A goal is saved whole: its
 * allocations are replaced in the same transaction.
 */
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Goal, GoalAllocation } from "@myfinancespace/core/types";
import type { Database } from "../client";
import { StorageError, idConflict, notFound } from "../errors";
import { newId } from "../ids";
import { LEDGER_CURRENCY, major, minor } from "../mapping";
import { goalAllocations, goals } from "../schema";
import { byPosition, withoutKeys } from "./records";

type GoalRow = typeof goals.$inferSelect;
type AllocationRow = typeof goalAllocations.$inferSelect;

function allocationRef(a: AllocationRow): GoalAllocation["ref"] {
  return a.ledgerAccountId ? { kind: "account", id: a.ledgerAccountId } : { kind: "holding", id: a.holdingId! };
}

function goalFromRows(g: GoalRow, allocations: AllocationRow[]): Goal {
  return {
    id: g.id,
    name: g.name,
    kind: g.kind,
    target: major(g.targetMinor),
    targetDate: g.targetOn,
    allocations: allocations.map((a) => ({ ref: allocationRef(a), amount: major(a.amountMinor) })),
    monthlyPlan: major(g.monthlyPlanMinor),
    status: g.status,
    note: g.note,
  };
}

export function goalRepository(db: Database) {
  async function load(userId: string, ids?: string[]): Promise<Goal[]> {
    const rows = await db
      .select()
      .from(goals)
      .where(and(eq(goals.userId, userId), isNull(goals.deletedAt), ids ? inArray(goals.id, ids) : undefined))
      .orderBy(...byPosition(goals));
    if (!rows.length) return [];
    const allocations = await db
      .select()
      .from(goalAllocations)
      .where(
        and(
          eq(goalAllocations.userId, userId),
          isNull(goalAllocations.deletedAt),
          inArray(
            goalAllocations.goalId,
            rows.map((g) => g.id),
          ),
        ),
      )
      .orderBy(asc(goalAllocations.position), asc(goalAllocations.id));
    return rows.map((g) =>
      goalFromRows(
        g,
        allocations.filter((a) => a.goalId === g.id),
      ),
    );
  }

  return {
    list: (userId: string) => load(userId),

    async get(userId: string, id: string): Promise<Goal | undefined> {
      return (await load(userId, [id]))[0];
    },

    /** Creates or replaces the goal and its allocations. Saving a deleted goal restores it. */
    async save(userId: string, goal: Goal, options: { position?: number } = {}): Promise<Goal> {
      return db.transaction(async (tx) => {
        const values = {
          id: goal.id,
          userId,
          name: goal.name,
          kind: goal.kind,
          currency: LEDGER_CURRENCY,
          targetMinor: minor(goal.target),
          targetOn: goal.targetDate,
          monthlyPlanMinor: minor(goal.monthlyPlan),
          status: goal.status,
          note: goal.note,
          position:
            options.position ?? sql`(select coalesce(max(${goals.position}), -1) + 1 from ${goals} where ${goals.userId} = ${userId})`,
        };
        const saved = await tx
          .insert(goals)
          .values(values)
          .onConflictDoUpdate({
            target: goals.id,
            set: { ...withoutKeys(values, ["id", "userId", "position"]), deletedAt: null, updatedAt: sql`now()` },
            setWhere: eq(goals.userId, userId),
          })
          .returning({ id: goals.id });
        if (!saved.length) throw idConflict("goal", goal.id);

        await tx
          .update(goalAllocations)
          .set({ deletedAt: sql`now()` })
          .where(and(eq(goalAllocations.userId, userId), eq(goalAllocations.goalId, goal.id), isNull(goalAllocations.deletedAt)));
        if (goal.allocations.length) {
          await tx.insert(goalAllocations).values(
            goal.allocations.map((a, position) => {
              if (a.ref.kind !== "account" && a.ref.kind !== "holding") {
                throw new StorageError("invalid_record", `A goal can't hold a ${a.ref.kind}`);
              }
              return {
                id: newId(),
                userId,
                goalId: goal.id,
                ledgerAccountId: a.ref.kind === "account" ? a.ref.id : null,
                holdingId: a.ref.kind === "holding" ? a.ref.id : null,
                amountMinor: minor(a.amount),
                position,
              };
            }),
          );
        }
        return goal;
      });
    },

    async delete(userId: string, id: string): Promise<void> {
      const deleted = await db
        .update(goals)
        .set({ deletedAt: sql`now()` })
        .where(and(eq(goals.userId, userId), eq(goals.id, id), isNull(goals.deletedAt)))
        .returning({ id: goals.id });
      if (!deleted.length) throw notFound("goal", id);
    },

    async restore(userId: string, id: string): Promise<Goal> {
      await db
        .update(goals)
        .set({ deletedAt: null })
        .where(and(eq(goals.userId, userId), eq(goals.id, id), isNotNull(goals.deletedAt)));
      const goal = (await load(userId, [id]))[0];
      if (!goal) throw notFound("goal", id);
      return goal;
    },
  };
}
