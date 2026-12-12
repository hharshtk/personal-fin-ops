/**
 * Bills the server schedules (Article 7): each commitment with a first due
 * date gets one bill per due date, created ahead of time, so every client
 * shows the same bills. Rules for when a bill falls due live in the core
 * (`scheduledDueDates`). Status is never stored: it comes from the payments
 * recorded against each bill.
 */
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { scheduledDueDates } from "@myfinancespace/core/occurrences";
import type { ISODate } from "@myfinancespace/core/types";
import type { Database } from "../client";
import { newId } from "../ids";
import { billOccurrences, commitments, transactions } from "../schema";

export function billSchedule(db: Database) {
  return {
    /**
     * Creates the bills that scheduled commitments have due from `from` to
     * `to` and that don't exist yet. Safe to run again or at the same time:
     * a bill already there for that commitment and day is left alone.
     */
    async schedule(userId: string, { from, to }: { from: ISODate; to: ISODate }): Promise<number> {
      const scheduled = await db
        .select()
        .from(commitments)
        .where(and(eq(commitments.userId, userId), isNull(commitments.deletedAt), isNotNull(commitments.startsOn), ne(commitments.kind, "card")));
      if (!scheduled.length) return 0;
      const existing = await db
        .select({ commitmentId: billOccurrences.commitmentId, dueOn: billOccurrences.dueOn })
        .from(billOccurrences)
        .where(
          and(
            eq(billOccurrences.userId, userId),
            isNull(billOccurrences.deletedAt),
            inArray(
              billOccurrences.commitmentId,
              scheduled.map((c) => c.id),
            ),
            gte(billOccurrences.dueOn, from),
            lte(billOccurrences.dueOn, to),
          ),
        );
      const have = new Set(existing.map((o) => `${o.commitmentId}|${o.dueOn}`));
      const rows = scheduled.flatMap((c) =>
        scheduledDueDates({ kind: c.kind, cadence: c.cadence, day: c.day, startsOn: c.startsOn ?? undefined }, from, to)
          .filter((dueOn) => !have.has(`${c.id}|${dueOn}`))
          .map((dueOn) => ({ id: newId(), userId, commitmentId: c.id, dueOn, currency: c.currency, expectedAmountMinor: c.amountMinor })),
      );
      // Two reads at once may both try a bill: the unique (commitment, day) index keeps one.
      if (rows.length) await db.insert(billOccurrences).values(rows).onConflictDoNothing();
      return rows.length;
    },

    /**
     * Withdraws a scheduled commitment's bills that nothing has paid: those due
     * from `from` on, and any before its first due date. The next `schedule`
     * creates them again from the commitment's current terms. Bills with a
     * payment against them stay as they are. Commitments without a first due
     * date keep their bills, since nothing would schedule them again.
     */
    async unschedule(userId: string, commitmentId: string, { from }: { from: ISODate }): Promise<void> {
      const o = billOccurrences;
      const [commitment] = await db
        .select({ startsOn: commitments.startsOn })
        .from(commitments)
        .where(and(eq(commitments.userId, userId), eq(commitments.id, commitmentId)));
      if (!commitment?.startsOn) return;
      await db
        .update(o)
        .set({ deletedAt: sql`now()` })
        .where(
          and(
            eq(o.userId, userId),
            eq(o.commitmentId, commitmentId),
            isNull(o.deletedAt),
            or(gte(o.dueOn, from), lt(o.dueOn, commitment.startsOn)),
            sql`not exists (select 1 from ${transactions} where ${transactions.userId} = ${o.userId}
              and ${transactions.occurrenceId} = ${o.id} and ${transactions.deletedAt} is null)`,
          ),
        );
    },
  };
}
