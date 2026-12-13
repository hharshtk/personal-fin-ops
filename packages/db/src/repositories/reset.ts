/**
 * `workspace.reset`: a clean slate. Every record the user owns is deleted in
 * one transaction, softly like any other delete (Article 6), so a device that
 * synced the records learns they went. The user, their sign-in, profile and
 * preferences stay, so the account reads back as a new one does: empty.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "../client";
import {
  billOccurrences,
  cardRewards,
  cardStatements,
  categories,
  commitments,
  equityActivities,
  equityMarketInputs,
  equityPlans,
  equityPurchaseDates,
  equityVestingTranches,
  goalAllocations,
  goals,
  holdings,
  insurancePolicies,
  ledgerAccounts,
  loans,
  netWorthSnapshots,
  physicalAssets,
  sips,
  statementImports,
  transactions,
} from "../schema";
import type { OwnedTable } from "./records";

/**
 * Every table of records a user owns: each has `user_id` and `deleted_at`.
 * A new one goes here too; the tests fail until it does.
 */
const RECORD_TABLES: OwnedTable[] = [
  transactions,
  statementImports,
  billOccurrences,
  cardStatements,
  cardRewards,
  commitments,
  goalAllocations,
  goals,
  equityActivities,
  equityPurchaseDates,
  equityVestingTranches,
  equityPlans,
  equityMarketInputs,
  netWorthSnapshots,
  insurancePolicies,
  physicalAssets,
  sips,
  holdings,
  loans,
  ledgerAccounts,
  categories,
];

export function workspaceReset(db: Database) {
  return {
    /** Deletes every live record of the user's, all at once. Returns how many went; a second reset finds none. */
    async reset(userId: string): Promise<{ deleted: number }> {
      return db.transaction(async (tx) => {
        let deleted = 0;
        for (const t of RECORD_TABLES) {
          const rows = await tx
            .update(t)
            .set({ deletedAt: sql`now()` } as never)
            .where(and(eq(t.userId, userId), isNull(t.deletedAt)))
            .returning({ id: t.id });
          deleted += rows.length;
        }
        return { deleted };
      });
    },
  };
}
