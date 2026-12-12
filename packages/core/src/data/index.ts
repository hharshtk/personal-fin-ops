/**
 * The demonstration workspace: synthetic fixtures run through the same
 * `createWorkspace` rules as any account. The web app doesn't use it: it
 * shows each signed-in user's own records from `/api/v1/workspace`. The
 * mobile app (until it calls the API, G15) and the database seed do.
 *
 * The exports below keep their earlier names, each bound to the demo.
 */
import { formatDate } from "../format";
import { amountFor } from "../transactions";
import { createWorkspace, type WorkspaceData } from "../workspace";
import { CARD_REWARDS } from "./card-rewards";
import {
  AS_OF,
  ASSETS,
  CARD_OPENING,
  CARDS,
  CASH_ACCOUNTS,
  CATEGORIES,
  COMMITMENTS,
  DATA_START,
  GOALS,
  HOLDINGS,
  LOANS,
  POLICIES,
  PROFILE,
  SIPS,
} from "./core";
import { EQUITY_MARKET_INPUTS, EQUITY_PLANS } from "./employee-equity";
import { NET_WORTH_HISTORY, PAST_FLOWS } from "./history";
import { CALENDAR_MONTHS, OCCURRENCES, STATEMENTS, TRANSACTIONS } from "./ledger";

export {
  CALENDAR_MONTHS,
  CARD_REWARDS,
  EQUITY_MARKET_INPUTS,
  EQUITY_PLANS,
  AS_OF,
  ASSETS,
  CARDS,
  CASH_ACCOUNTS,
  CATEGORIES,
  COMMITMENTS,
  GOALS,
  HOLDINGS,
  LOANS,
  OCCURRENCES,
  POLICIES,
  PROFILE,
  SIPS,
  STATEMENTS,
  TRANSACTIONS,
};

/**
 * A fixture balance already includes every seeded transaction. The opening
 * balance is the balance before them, on the day the ledger starts.
 */
const seededDelta = (accountId: string) => TRANSACTIONS.reduce((sum, t) => sum + amountFor(t, accountId), 0);

export const DEMO_DATA: WorkspaceData = {
  categories: CATEGORIES,
  cashAccounts: CASH_ACCOUNTS,
  cards: CARDS,
  openingBalances: Object.fromEntries([
    ...CASH_ACCOUNTS.map((a) => [a.id, { amount: Math.round((a.balance - seededDelta(a.id)) * 100) / 100, on: DATA_START }]),
    ...CARDS.map((c) => [c.id, { amount: -CARD_OPENING[c.id], on: DATA_START }]),
  ]),
  loans: LOANS,
  holdings: HOLDINGS,
  sips: SIPS,
  assets: ASSETS,
  policies: POLICIES,
  goals: GOALS,
  commitments: COMMITMENTS,
  transactions: TRANSACTIONS,
  statements: STATEMENTS,
  occurrences: OCCURRENCES,
  equityPlans: EQUITY_PLANS,
  equityMarketInputs: EQUITY_MARKET_INPUTS,
  cardRewards: CARD_REWARDS,
  netWorthHistory: NET_WORTH_HISTORY,
  pastFlows: PAST_FLOWS,
  portfolioXirr: 13.4,
};

/** The demonstration workspace, as of the fixtures' date. */
export const DEMO = createWorkspace(DEMO_DATA, AS_OF);

export const DATA_START_DATE = DATA_START;
export const AS_OF_MONTH = DEMO.month;
export const DAYS_LEFT_IN_MONTH = DEMO.daysLeftInMonth;
export const BUDGET_MONTHS = DEMO.budgetMonths;
export const ledgerAccountIds = DEMO.ledgerAccountIds;

export const {
  getAccount,
  getCard,
  getLoan,
  getHolding,
  getAsset,
  getPolicy,
  getGoal,
  getCommitment,
  getCategory,
  ledgerAccountName,
  ledgerAccountShort,
  accountLedger,
  accountBalance,
  cardBillPayments,
  remainingBillAmount,
  cardStatus,
  loanSchedule,
  loanStatus,
  portfolioSummary,
  netWorthNow,
  netWorthHistory,
  netWorthChange,
  flowForMonth,
  monthFlows,
  budgetFor,
  commitmentPayer,
  upcomingOccurrences,
  goalProgress,
  effectiveStatus,
  paidOccurrenceIds,
  billFor,
  upcomingBills,
  paymentFor,
  earlierOccurrences,
  planOccurrencePayment,
  attentionItems,
  entityName,
  draftAccountIds,
  draftCategories,
  transactionDraft,
  withDraftKind,
  planTransaction,
} = DEMO;

export const daysFromAsOf = DEMO.daysFromToday;
export const dataNote = `Demonstration data · as of ${formatDate(AS_OF, "d MMM yyyy")}`;

export {
  ASSET_CLASSES,
  amountFor,
  entityHref,
  isCashAccount,
  monthRange,
  touches,
  type BudgetLine,
  type LedgerRow,
} from "../workspace";
