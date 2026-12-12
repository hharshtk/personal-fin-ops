/**
 * Everything one user's workspace shows, read in one go, in the shape the
 * core's `createWorkspace` takes (`WorkspaceData`). `/api/v1/workspace`
 * returns it, and the screens compute every figure from it.
 */
import type { AccountPreferences } from "@myfinancespace/core/preferences";
import type { ISODate } from "@myfinancespace/core/types";
import type { WorkspaceData } from "@myfinancespace/core/workspace";
import { notFound } from "../errors";
import type { CardRewards, StatementRecord } from "./mappings";
import type { RepositorySet } from "./index";
import type { UserProfile } from "./users";

export interface Workspace extends WorkspaceData {
  profile: UserProfile;
  preferences: AccountPreferences;
  statements: StatementRecord[];
  cardRewards: Record<string, CardRewards>;
}

export function workspaceQuery(r: RepositorySet) {
  return {
    /** Loads the whole workspace as of `today`, the user's own date (Article 6). */
    async load(userId: string, { today }: { today: ISODate }): Promise<Workspace> {
      const [
        profile,
        preferences,
        categories,
        cashAccounts,
        cashRecords,
        cardRecords,
        loans,
        holdingRecords,
        sips,
        assets,
        policies,
        goals,
        commitments,
        transactions,
        statements,
        occurrences,
        equityPlans,
        equityMarketInputs,
        rewards,
        snapshots,
      ] = await Promise.all([
        r.users.get(userId),
        r.users.preferences.get(userId),
        r.categories.list(userId),
        r.cashAccounts.listWithBalances(userId),
        r.cashAccounts.list(userId),
        r.cards.list(userId),
        r.loans.list(userId),
        r.holdings.list(userId),
        r.sips.list(userId),
        r.assets.list(userId),
        r.policies.list(userId),
        r.goals.list(userId),
        r.commitments.list(userId),
        r.transactions.list(userId),
        r.statements.list(userId),
        r.occurrences.listWithStatus(userId, { today }),
        r.equityPlans.list(userId),
        r.equityMarketInputs.list(userId),
        r.cardRewards.list(userId),
        r.netWorthSnapshots.list(userId),
      ]);
      if (!profile) throw notFound("user", userId);

      const sipFor = new Map(sips.map((s) => [s.holdingId, s.id]));
      return {
        profile,
        preferences,
        categories,
        cashAccounts,
        cards: cardRecords.map(({ openingBalance: _balance, openingBalanceOn: _on, ...card }) => card),
        openingBalances: Object.fromEntries(
          [...cashRecords, ...cardRecords].map((a) => [a.id, { amount: a.openingBalance, on: a.openingBalanceOn }]),
        ),
        loans,
        holdings: holdingRecords.map((h) => (sipFor.has(h.id) ? { ...h, sipId: sipFor.get(h.id) } : h)),
        sips,
        assets,
        policies,
        goals,
        commitments,
        transactions,
        statements,
        occurrences,
        equityPlans,
        equityMarketInputs,
        cardRewards: Object.fromEntries(rewards.map(({ id: _id, cardId, ...programme }) => [cardId, programme as CardRewards])),
        netWorthHistory: snapshots.map(({ id: _id, ...snapshot }) => snapshot),
      };
    },
  };
}
