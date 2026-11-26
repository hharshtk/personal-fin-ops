/**
 * Everything one user's workspace shows, read in one go and shaped like the
 * fixtures in `@myfinancespace/core/data`. It is the data-access half of G4:
 * the core's calculations can take these values as arguments instead of
 * reading fixtures.
 */
import type { AccountPreferences } from "@myfinancespace/core/preferences";
import type {
  CashAccount,
  Category,
  Commitment,
  CreditCard,
  EquityMarketInput,
  EquityPlan,
  Goal,
  Holding,
  ISODate,
  Loan,
  NetWorthSnapshot,
  Occurrence,
  PhysicalAsset,
  Policy,
  Sip,
  Transaction,
} from "@myfinancespace/core/types";
import { notFound } from "../errors";
import type { CardRewards, StatementRecord } from "./mappings";
import type { RepositorySet } from "./index";
import type { UserProfile } from "./users";

export interface Workspace {
  profile: UserProfile;
  preferences: AccountPreferences;
  categories: Category[];
  cashAccounts: CashAccount[];
  cards: CreditCard[];
  /** What each card owed when its ledger starts (the fixtures' `CARD_OPENING`). */
  cardOpening: Record<string, number>;
  loans: Loan[];
  holdings: Holding[];
  sips: Sip[];
  assets: PhysicalAsset[];
  policies: Policy[];
  goals: Goal[];
  commitments: Commitment[];
  /** Newest first. */
  transactions: Transaction[];
  statements: StatementRecord[];
  occurrences: Occurrence[];
  equityPlans: EquityPlan[];
  equityMarketInputs: EquityMarketInput[];
  cardRewards: Record<string, CardRewards>;
  netWorthHistory: NetWorthSnapshot[];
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
        cardRecords,
        cardOpening,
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
        r.cards.list(userId),
        r.cards.openingOutstanding(userId),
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
        cardOpening,
        loans,
        holdings: holdingRecords.map(({ valuedOn: _valuedOn, ...h }) => (sipFor.has(h.id) ? { ...h, sipId: sipFor.get(h.id) } : h)),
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
