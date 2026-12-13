/**
 * One user's workspace: their records and every figure the screens show, as of
 * their "today" (CONSTITUTION.md, Articles 2 and 6).
 *
 * `createWorkspace` runs the same rules on any records: a signed-in user's own
 * from `/api/v1/workspace`, or the demonstration fixtures in
 * `@myfinancespace/core/data`. A new account has no records, so every list is
 * empty and every total is zero. Nothing here invents data.
 *
 * Pure: no clock, no fixtures, no module state. Each workspace caches its own
 * lookups.
 */
import { addMonths, daysInMonth, diffDays, formatDate, monthOf, parts } from "./format";
import { buildSchedule } from "./loans";
import { paysBill } from "./occurrences";
import {
  TYPE_GROUPS,
  amountFor,
  draftKindOf,
  touches,
  type NewTransaction,
  type TransactionDraft,
  type TransactionKind,
} from "./transactions";
import type {
  AssetClass,
  AttentionItem,
  CardRewards,
  CashAccount,
  Category,
  Commitment,
  CreditCard,
  EntityRef,
  EquityMarketInput,
  EquityPlan,
  Goal,
  Holding,
  ISODate,
  Loan,
  MonthFlow,
  MonthKey,
  NetWorthSnapshot,
  Occurrence,
  OccurrenceStatus,
  PaymentMethod,
  PhysicalAsset,
  Policy,
  ScheduleRow,
  Sip,
  Statement,
  Transaction,
  TxnType,
} from "./types";

export { amountFor, touches, type NewTransaction };

/* ───────────── The records ───────────── */

export interface WorkspaceData {
  categories: Category[];
  /** `balance` is as stored. The workspace recomputes it from the opening balance and the transactions it is given. */
  cashAccounts: CashAccount[];
  cards: CreditCard[];
  /**
   * Each ledger account's balance at the start of `on`, before that day's
   * transactions. Negative for a card while money is owed.
   */
  openingBalances: Record<string, { amount: number; on: ISODate }>;
  loans: Loan[];
  holdings: Holding[];
  sips: Sip[];
  assets: PhysicalAsset[];
  policies: Policy[];
  goals: Goal[];
  commitments: Commitment[];
  /** Newest first. */
  transactions: Transaction[];
  statements: Statement[];
  /** Bills, each with its status as of the day it was read. */
  occurrences: Occurrence[];
  equityPlans: EquityPlan[];
  equityMarketInputs: EquityMarketInput[];
  cardRewards: Record<string, CardRewards | undefined>;
  /** Month-end figures before the current month. */
  netWorthHistory: NetWorthSnapshot[];
  /** Totals for months before the ledger starts. The fixtures have some; stored workspaces don't. */
  pastFlows?: MonthFlow[];
  /** The portfolio's reported XIRR, until the core computes it from cash flows (G13). */
  portfolioXirr?: number;
}

export const EMPTY_WORKSPACE_DATA: WorkspaceData = {
  categories: [],
  cashAccounts: [],
  cards: [],
  openingBalances: {},
  loans: [],
  holdings: [],
  sips: [],
  assets: [],
  policies: [],
  goals: [],
  commitments: [],
  transactions: [],
  statements: [],
  occurrences: [],
  equityPlans: [],
  equityMarketInputs: [],
  cardRewards: {},
  netWorthHistory: [],
};

/* ───────────── Pure helpers that need no records ───────────── */

export const ASSET_CLASSES: { id: AssetClass; name: string; slot: number }[] = [
  { id: "mf", name: "Equity mutual funds", slot: 1 },
  { id: "equity", name: "Indian equity", slot: 2 },
  { id: "international", name: "International", slot: 3 },
  { id: "gold", name: "Gold", slot: 4 },
  { id: "retirement", name: "Retirement (EPF, PPF, NPS)", slot: 5 },
  { id: "debt", name: "Debt & bonds", slot: 6 },
];

/** Every month from `from` to `to`, inclusive. */
export function monthRange(from: MonthKey, to: MonthKey): MonthKey[] {
  const out: MonthKey[] = [];
  for (let m = from; m <= to; m = monthOf(addMonths(`${m}-01`, 1))) out.push(m);
  return out;
}

export function entityHref(ref: EntityRef): string {
  switch (ref.kind) {
    case "account":
      return `/accounts/${ref.id}`;
    case "card":
      return `/credit-cards/${ref.id}`;
    case "loan":
      return `/liabilities/${ref.id}`;
    case "holding":
      return `/investments?h=${ref.id}`;
    case "asset":
      return `/net-worth`;
    case "policy":
      return `/insurance`;
    case "goal":
      return `/goals`;
    case "commitment":
      return `/calendar`;
    case "category":
      return `/transactions?category=${ref.id}`;
    case "transaction":
      return `/transactions`;
  }
}

/** Change from `then` to `now` in percent. Zero when there is nothing to compare with. */
export function percentChange(now: number, then: number): number {
  return then ? ((now - then) / Math.abs(then)) * 100 : 0;
}

/** `part` as a percentage of `whole`. Zero when the whole is zero. */
export function shareOf(part: number, whole: number): number {
  return whole ? (part / whole) * 100 : 0;
}

export function isCashAccount(a: CashAccount | undefined): a is CashAccount {
  return Boolean(a);
}

export interface LedgerRow {
  txn: Transaction;
  amount: number;
  balance: number;
}

export interface BudgetLine {
  category: Category;
  budget: number;
  actual: number;
  ratio: number;
  remaining: number;
  count: number;
}

/** An occurrence with its effective status, and what is still owed on it (or what was paid). */
export interface Bill {
  o: Occurrence;
  status: OccurrenceStatus;
  paidOn?: string;
  amount: number;
}

export interface BillTotal {
  count: number;
  amount: number;
}

const total = (bills: Bill[]): BillTotal => ({ count: bills.length, amount: bills.reduce((s, b) => s + b.amount, 0) });

/** What is late, what the user must pay, what will pay itself, and what this month has cleared. */
export function billSummary(bills: Bill[], asOf: ISODate, days = 30) {
  const soon = (b: Bill) => diffDays(b.o.date, asOf) <= days;
  return {
    overdue: total(bills.filter((b) => b.status === "overdue")),
    due: total(bills.filter((b) => b.status === "due" && soon(b))),
    autopay: total(bills.filter((b) => b.status === "scheduled" && soon(b))),
    paidThisMonth: total(bills.filter((b) => b.status === "paid" && b.o.date.startsWith(monthOf(asOf)))),
  };
}

/** Bills that wait for the user to pay them. */
export function needsPayment(b: Pick<Bill, "status">): boolean {
  return b.status === "due" || b.status === "overdue";
}

export interface OccurrencePayment {
  commitment: Commitment;
  txn: NewTransaction;
  /** Card bills settle once payments cover the statement; everything else is marked paid. */
  marksPaid: boolean;
}

/** Indian digit grouping, no decimals, for attention copy. */
function formatAmount(n: number) {
  const s = Math.round(n).toString();
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  return "₹" + (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3 : last3);
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const byIdMap = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));

/* ───────────── The workspace ───────────── */

export function createWorkspace(data: WorkspaceData, today: ISODate) {
  const { categories, cashAccounts, cards, loans, holdings, assets, policies, goals, commitments, occurrences, statements } = data;

  const accountMap = byIdMap(cashAccounts);
  const cardMap = byIdMap(cards);
  const loanMap = byIdMap(loans);
  const holdingMap = byIdMap(holdings);
  const assetMap = byIdMap(assets);
  const policyMap = byIdMap(policies);
  const goalMap = byIdMap(goals);
  const commitmentMap = byIdMap(commitments);
  const categoryMap = byIdMap(categories);
  const occurrenceMap = byIdMap(occurrences);
  const occurrenceAt = new Map(occurrences.map((o) => [`${o.commitmentId}|${o.date}`, o]));

  const month: MonthKey = monthOf(today);
  const todayParts = parts(today);
  const daysLeftInMonth = daysInMonth(todayParts.y, todayParts.m) - todayParts.d;
  const openingDates = Object.values(data.openingBalances)
    .map((o) => o.on)
    .sort();
  /** The first day any account's ledger covers. With no accounts, the start of this month. */
  const ledgerStart: ISODate = openingDates[0] ?? `${month}-01`;
  const ledgerMonths = monthRange(monthOf(ledgerStart), month);
  /** The bills calendar: last month to three months ahead. */
  const calendarMonths = [-1, 0, 1, 2, 3].map((n) => monthOf(addMonths(`${month}-01`, n)));

  /* ── Lookups and names ── */

  const getAccount = (id: string) => accountMap.get(id);
  const getCard = (id: string) => cardMap.get(id);
  const getLoan = (id: string) => loanMap.get(id);
  const getHolding = (id: string) => holdingMap.get(id);
  const getAsset = (id: string) => assetMap.get(id);
  const getPolicy = (id: string) => policyMap.get(id);
  const getGoal = (id: string) => goalMap.get(id);
  const getCommitment = (id: string) => commitmentMap.get(id);
  const getCategory = (id: string): Category => categoryMap.get(id) ?? { id, name: id, group: "lifestyle" };

  function ledgerAccountName(id: string, { withMask = true } = {}): string {
    const a = accountMap.get(id);
    if (a) return withMask && a.mask ? `${a.name} ••${a.mask}` : a.name;
    const c = cardMap.get(id);
    if (c) return withMask ? `${c.name} ••${c.mask}` : c.name;
    return id;
  }

  function ledgerAccountShort(id: string): string {
    const a = accountMap.get(id);
    if (a) {
      if (a.kind === "cash") return "Cash";
      if (a.kind === "wallet") return a.name;
      const bank = a.institution === "State Bank of India" ? "SBI" : a.institution.replace(" Bank", "");
      return `${bank} ${a.kind === "fd" ? "FD" : a.kind === "rd" ? "RD" : a.kind === "current" ? "Current" : "Savings"}`;
    }
    const c = cardMap.get(id);
    if (c) return c.name.replace(`${c.institution.split(" ")[0]} `, "");
    return id;
  }

  /** Accounts and cards that carry everyday transactions (deposits don't). */
  const ledgerAccountIds = [
    ...cashAccounts.filter((a) => a.kind === "savings" || a.kind === "current" || a.kind === "cash" || a.kind === "wallet").map((a) => a.id),
    ...cards.map((c) => c.id),
  ];

  /* ── Ledger ── */

  const openingOf = (accountId: string) => data.openingBalances[accountId] ?? { amount: 0, on: ledgerStart };

  /** Each transaction on the account from its opening date, newest first, with the balance after it. */
  function accountLedger(accountId: string, txns: Transaction[] = data.transactions): LedgerRow[] {
    const opening = openingOf(accountId);
    const rows = txns
      .filter((t) => touches(t, accountId) && t.date >= opening.on)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    let balance = opening.amount;
    const out: LedgerRow[] = [];
    for (const txn of rows) {
      const amount = amountFor(txn, accountId);
      balance += amount;
      out.push({ txn, amount, balance: round2(balance) });
    }
    return out.reverse();
  }

  /** The opening balance plus every transaction since. Negative for a card while money is owed. */
  function accountBalance(accountId: string, txns: Transaction[] = data.transactions): number {
    const opening = openingOf(accountId);
    return round2(txns.reduce((sum, t) => (t.date >= opening.on ? sum + amountFor(t, accountId) : sum), opening.amount));
  }

  /* ── Cards ── */

  const cardCommitmentOf = (cardId: string) => commitments.find((c) => c.kind === "card" && c.link?.id === cardId);

  function cardBillPayments(occurrenceId: string, cardId: string, txns: Transaction[]) {
    return txns.filter((t) => t.occurrenceId === occurrenceId && paysBill(t, { kind: "card", cardId }));
  }

  function remainingBillAmount(occurrence: Occurrence, txns: Transaction[]): number {
    const commitment = commitmentMap.get(occurrence.commitmentId);
    if (commitment?.kind !== "card" || !commitment.link) return occurrence.amount;
    const paid = cardBillPayments(occurrence.id, commitment.link.id, txns).reduce((sum, t) => sum - t.amount, 0);
    return Math.max(0, round2(occurrence.amount - paid));
  }

  function cardStatus(cardId: string, txns: Transaction[] = data.transactions) {
    const card = cardMap.get(cardId)!;
    const commitment = cardCommitmentOf(cardId);
    const outstanding = round2(-accountBalance(cardId, txns)) + 0;
    const cardStatements = statements
      .filter((s) => s.cardId === cardId)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map((s) => {
        // The bill that settles this statement. The fixtures name card bills `<commitment>@<due date>` (G2).
        const billId = commitment ? (occurrenceAt.get(`${commitment.id}|${s.due}`)?.id ?? `${commitment.id}@${s.due}`) : undefined;
        const payments = billId ? cardBillPayments(billId, cardId, txns) : [];
        const paid = round2(payments.reduce((sum, t) => sum - t.amount, 0));
        const remaining = Math.max(0, round2(s.amount - paid));
        const minimumRemaining = s.minimumDue === undefined ? undefined : Math.min(remaining, Math.max(0, round2(s.minimumDue - paid)));
        const paidOn = remaining === 0 ? payments.reduce<ISODate | undefined>((latest, t) => (!latest || t.date > latest ? t.date : latest), undefined) : undefined;
        return { ...s, paidOn, paid, remaining, minimumRemaining, payments };
      });
    const last = cardStatements[cardStatements.length - 1];
    const unpaid = cardStatements.reduce((sum, s) => sum + s.remaining, 0);
    const unbilled = Math.max(0, round2(outstanding - unpaid));
    const nextStatement = addMonths(today, Number(today.slice(8)) >= card.statementDay ? 1 : 0, card.statementDay);
    return {
      card,
      commitment,
      outstanding,
      lastStatement: last,
      nextStatement,
      statementDue: unpaid,
      unbilled,
      available: card.limit - outstanding,
      utilization: card.limit > 0 ? outstanding / card.limit : 0,
      statements: cardStatements,
    };
  }

  /* ── Loans ── */

  const schedules = new Map<string, ScheduleRow[]>();
  function loanSchedule(id: string): ScheduleRow[] {
    const loan = loanMap.get(id);
    if (!loan) return [];
    if (!schedules.has(id)) schedules.set(id, buildSchedule(loan));
    return schedules.get(id)!;
  }

  function loanStatus(id: string) {
    const loan = loanMap.get(id)!;
    const rows = loanSchedule(id);
    const paid = rows.filter((r) => r.date <= today);
    const next = rows.find((r) => r.date > today);
    const outstanding = paid.length ? paid[paid.length - 1].balance : loan.principal;
    return {
      loan,
      outstanding,
      paidCount: paid.length,
      remainingCount: rows.length - paid.length,
      next,
      endDate: rows.length ? rows[rows.length - 1].date : loan.firstEmi,
      principalRepaid: loan.principal - outstanding,
      progress: loan.principal > 0 ? (loan.principal - outstanding) / loan.principal : 0,
      interestPaid: paid.reduce((s, r) => s + r.interest, 0),
      interestRemaining: rows.filter((r) => r.date > today).reduce((s, r) => s + r.interest, 0),
    };
  }

  /* ── Investments ── */

  function portfolioSummary() {
    const byClass = ASSET_CLASSES.map((c) => {
      const hs = holdings.filter((h) => h.assetClass === c.id);
      const invested = hs.reduce((s, h) => s + h.invested, 0);
      const current = hs.reduce((s, h) => s + h.current, 0);
      return { ...c, invested, current, gain: current - invested, count: hs.length };
    });
    const invested = byClass.reduce((s, c) => s + c.invested, 0);
    const current = byClass.reduce((s, c) => s + c.current, 0);
    const dayChange = holdings.reduce((s, h) => s + (h.current * (h.dayChangePct ?? 0)) / (100 + (h.dayChangePct ?? 0)), 0);
    return { byClass, invested, current, gain: current - invested, dayChange: Math.round(dayChange), xirr: data.portfolioXirr };
  }

  /* ── Net worth ── */

  function netWorthNow(txns: Transaction[] = data.transactions): NetWorthSnapshot & {
    netWorth: number;
    assets: number;
    liquid: number;
    deposits: number;
    loans: number;
    cards: number;
  } {
    const liquid = cashAccounts.filter((a) => a.liquid).reduce((s, a) => s + accountBalance(a.id, txns), 0);
    const deposits = cashAccounts.filter((a) => !a.liquid).reduce((s, a) => s + accountBalance(a.id, txns), 0);
    const investments = holdings.filter((h) => h.assetClass !== "retirement").reduce((s, h) => s + h.current, 0);
    const retirement = holdings.filter((h) => h.assetClass === "retirement").reduce((s, h) => s + h.current, 0);
    const realEstate = assets.filter((a) => a.kind === "real_estate").reduce((s, a) => s + a.currentValue, 0);
    const vehicles = assets.filter((a) => a.kind === "vehicle").reduce((s, a) => s + a.currentValue, 0);
    const gold = assets.filter((a) => a.kind === "gold").reduce((s, a) => s + a.currentValue, 0);
    const loanTotal = loans.reduce((s, l) => s + loanStatus(l.id).outstanding, 0);
    const cardTotal = cards.reduce((s, c) => s + cardStatus(c.id, txns).outstanding, 0);
    const cash = liquid + deposits;
    const assetTotal = cash + investments + retirement + realEstate + vehicles + gold;
    const liabilities = loanTotal + cardTotal;
    return {
      month,
      cash,
      liquid,
      deposits,
      investments,
      retirement,
      realEstate,
      vehicles,
      gold,
      liabilities,
      loans: loanTotal,
      cards: cardTotal,
      assets: assetTotal,
      netWorth: assetTotal - liabilities,
    };
  }

  /** Month-end history, then this month so far. */
  function netWorthHistory(txns: Transaction[] = data.transactions) {
    const past = data.netWorthHistory.filter((s) => s.month < month);
    return [...past, netWorthNow(txns)].map((s) => ({
      ...s,
      assets: s.cash + s.investments + s.retirement + s.realEstate + s.vehicles + s.gold,
      netWorth: s.cash + s.investments + s.retirement + s.realEstate + s.vehicles + s.gold - s.liabilities,
    }));
  }

  /** Net worth now against the end of last month. Without last month on record, no change and no month. */
  function netWorthChange(txns: Transaction[] = data.transactions): { amount: number; pct: number; sinceMonth?: MonthKey } {
    const hist = netWorthHistory(txns);
    const prev = hist[hist.length - 2];
    if (!prev) return { amount: 0, pct: 0 };
    const amount = hist[hist.length - 1].netWorth - prev.netWorth;
    return { amount, pct: prev.netWorth ? (amount / Math.abs(prev.netWorth)) * 100 : 0, sinceMonth: prev.month };
  }

  /* ── Cash flow and budgets ── */

  function flowForMonth(m: MonthKey, txns: Transaction[] = data.transactions): MonthFlow {
    let income = 0,
      spending = 0,
      emis = 0,
      invested = 0;
    for (const t of txns) {
      if (monthOf(t.date) !== m) continue;
      if (t.type === "income" || t.type === "dividend" || t.type === "interest") income += t.amount;
      else if (t.type === "expense" || t.type === "refund") spending -= t.amount;
      else if (t.type === "emi") emis -= t.amount;
      else if (t.type === "investment") invested -= t.amount;
    }
    return { month: m, income, spending, emis, invested };
  }

  function monthFlows(txns: Transaction[] = data.transactions): MonthFlow[] {
    return [...(data.pastFlows ?? []), ...ledgerMonths.map((m) => flowForMonth(m, txns))];
  }

  /**
   * Take-home pay a month: the average income of the last three full months
   * that had any, or this month's so far. Zero until income is recorded.
   */
  function monthlyTakeHome(txns: Transaction[] = data.transactions): number {
    const earlier = monthFlows(txns)
      .filter((f) => f.month < month && f.income > 0)
      .slice(-3);
    if (earlier.length) return Math.round(earlier.reduce((s, f) => s + f.income, 0) / earlier.length);
    return Math.max(0, Math.round(flowForMonth(month, txns).income));
  }

  function budgetFor(m: MonthKey, txns: Transaction[] = data.transactions): BudgetLine[] {
    return categories
      .filter((c) => c.budget)
      .map((category) => {
        const rows = txns.filter((t) => t.categoryId === category.id && monthOf(t.date) === m && (t.type === "expense" || t.type === "refund"));
        const actual = -rows.reduce((s, t) => s + t.amount, 0);
        return {
          category,
          budget: category.budget!,
          actual,
          ratio: actual / category.budget!,
          remaining: category.budget! - actual,
          count: rows.length,
        };
      });
  }

  /* ── Commitments and goals ── */

  const commitmentPayer = (id: string) => ledgerAccountName(id);

  const upcomingOccurrences = (days = 30) => occurrences.filter((o) => o.status !== "paid" && diffDays(o.date, today) <= days);

  function goalProgress(goalId: string) {
    const g = goalMap.get(goalId)!;
    const saved = g.allocations.reduce((s, a) => s + a.amount, 0);
    return { goal: g, saved, ratio: g.target > 0 ? saved / g.target : 0, gap: g.target - saved };
  }

  /* ── Bills (payments) ── */

  /** The status of an occurrence once the ids in `paid` count as paid. */
  function effectiveStatus(o: Occurrence, paid: ReadonlySet<string>): { status: OccurrenceStatus; paidOn?: string } {
    if (paid.has(o.id)) return { status: "paid", paidOn: today };
    return { status: o.status, paidOn: o.paidOn };
  }

  /**
   * Bills paid since the records were read: ones with a payment the user just
   * recorded against them, and card bills whose payments now cover the
   * statement. Deleting the payment makes the bill unpaid again.
   */
  function paidOccurrenceIds(txns: Transaction[]): Set<string> {
    const recorded = new Set(txns.filter((t) => t.source === "manual" && t.occurrenceId && t.amount < 0).map((t) => t.occurrenceId));
    const paid = new Set<string>();
    for (const o of occurrences) {
      if (o.status === "paid") continue;
      const isCard = commitmentMap.get(o.commitmentId)?.kind === "card";
      if (isCard ? remainingBillAmount(o, txns) === 0 : recorded.has(o.id)) paid.add(o.id);
    }
    return paid;
  }

  function billFor(o: Occurrence, txns: Transaction[], paid: ReadonlySet<string>): Bill {
    const status = effectiveStatus(o, paid);
    return { o, ...status, amount: status.status === "paid" ? o.amount : remainingBillAmount(o, txns) };
  }

  /**
   * Bills from the start of this month to `days` ahead that still need paying
   * or are scheduled. Ones in `paid` stay listed, stamped as paid, rather than vanish.
   */
  function upcomingBills(
    txns: Transaction[] = data.transactions,
    paid: ReadonlySet<string> = new Set(),
    { days = 10, limit = 8 }: { days?: number; limit?: number } = {},
  ): Bill[] {
    return occurrences
      .filter((o) => o.date >= `${month}-01` && diffDays(o.date, today) <= days)
      .map((o) => billFor(o, txns, paid))
      .filter((b) => b.status !== "paid" || paid.has(b.o.id))
      .slice(0, limit);
  }

  /** The transaction that paid an occurrence, or the latest part payment of a card bill. */
  function paymentFor(o: Occurrence, txns: Transaction[]): Transaction | undefined {
    const c = commitmentMap.get(o.commitmentId);
    if (c?.kind === "card" && c.link) return cardBillPayments(o.id, c.link.id, txns)[0];
    return o.txnId ? txns.find((t) => t.id === o.txnId) : txns.find((t) => t.source === "manual" && t.occurrenceId === o.id);
  }

  /** The last few times this commitment came round before `o`, newest first. */
  function earlierOccurrences(o: Occurrence, limit = 4): Occurrence[] {
    return occurrences
      .filter((x) => x.commitmentId === o.commitmentId && x.date < o.date)
      .slice(-limit)
      .reverse();
  }

  /**
   * The transaction that pays `occ` from its commitment's paying account, or
   * null when it can't be paid: unknown commitment, already paid, or an amount
   * that isn't positive or exceeds what is still owed. `amount` defaults to the
   * full remaining amount; only card bills owe less than the occurrence amount.
   */
  function planOccurrencePayment(
    occ: Occurrence,
    { txns, paid, amount: requested }: { txns: Transaction[]; paid: ReadonlySet<string>; amount?: number },
  ): OccurrencePayment | null {
    const c = commitmentMap.get(occ.commitmentId);
    if (!c || effectiveStatus(occ, paid).status === "paid") return null;
    const isCard = c.kind === "card";
    const remaining = isCard ? remainingBillAmount(occ, txns) : occ.amount;
    const amount = requested ?? remaining;
    if (!Number.isFinite(amount) || amount <= 0 || amount > remaining) return null;
    const type: TxnType = isCard
      ? "card_payment"
      : c.kind === "emi"
        ? "emi"
        : c.kind === "sip" || c.kind === "deposit"
          ? "investment"
          : c.kind === "transfer"
            ? "transfer"
            : "expense";
    const method: PaymentMethod = cardMap.has(c.payFromId) ? "Card" : isCard ? "Netbanking" : "UPI";
    return {
      commitment: c,
      marksPaid: !isCard,
      txn: {
        date: today,
        description: isCard ? `${c.name.replace(" bill", "")} bill payment` : c.name,
        amount: -amount,
        type,
        categoryId: c.categoryId,
        accountId: c.payFromId,
        counterpartyId: isCard ? c.link?.id : undefined,
        method,
        commitmentId: c.id,
        occurrenceId: occ.id,
        link: isCard ? undefined : c.link,
        note: isCard ? "Payment recorded in MyFinanceSpace" : "Marked as paid in MyFinanceSpace",
      },
    };
  }

  /* ── Attention ── */

  function attentionItems(txns: Transaction[] = data.transactions, paidIds: Set<string> = new Set(), reminderDays = 7): AttentionItem[] {
    const items: AttentionItem[] = [];
    for (const o of occurrences) {
      if (paidIds.has(o.id)) continue;
      const c = commitmentMap.get(o.commitmentId);
      if (!c) continue;
      const amount = c.kind === "card" ? remainingBillAmount(o, txns) : o.amount;
      if (o.status === "overdue") {
        items.push({
          id: `att-${o.id}`,
          severity: "critical",
          title: `${c.name} overdue`,
          detail: `${formatAmount(amount)} was due ${formatDate(o.date, "d MMM")}. Pay from ${ledgerAccountShort(c.payFromId)} to avoid a late fee.`,
          date: o.date,
          ref: { kind: "commitment", id: o.id },
          action: "Mark as paid",
        });
      } else if (o.status === "due" && diffDays(o.date, today) <= reminderDays) {
        items.push({
          id: `att-${o.id}`,
          severity: "warning",
          title: `${c.name} due ${formatDate(o.date, "d MMM")}`,
          detail: `${formatAmount(amount)} in ${diffDays(o.date, today)} days. Autopay is off.`,
          date: o.date,
          ref: c.kind === "card" && c.link ? c.link : { kind: "commitment", id: o.id },
          action: "Review bill",
        });
      }
    }
    const overspent = budgetFor(month, txns)
      .filter((b) => b.ratio > 1)
      .sort((a, b) => b.ratio - a.ratio)
      .slice(0, 2);
    for (const b of overspent) {
      items.push({
        id: `att-budget-${b.category.id}`,
        severity: "warning",
        title: `${b.category.name} at ${Math.round(b.ratio * 100)}% of budget`,
        detail: `${formatAmount(b.actual)} spent of ${formatAmount(b.budget)}, with ${daysLeftInMonth} days of the month left.`,
        ref: { kind: "category", id: b.category.id },
        action: "See transactions",
      });
    }
    // Paid insurance renewing within a month.
    for (const p of policies) {
      const days = diffDays(p.renewsOn, today);
      if (p.premium <= 0 || days < 0 || days > 30) continue;
      const autopay = commitments.find((c) => c.kind === "insurance" && c.link?.kind === "policy" && c.link.id === p.id)?.autopay;
      items.push({
        id: `att-policy-${p.id}`,
        severity: autopay ? "info" : "warning",
        title: `${p.name} renews ${formatDate(p.renewsOn, "d MMM")}`,
        detail: `${formatAmount(p.premium)} premium${autopay ? " on autopay" : ", no autopay"}. Compare quotes before it renews.`,
        date: p.renewsOn,
        ref: { kind: "policy", id: p.id },
        action: "Open policy",
      });
    }
    // Deposits maturing within a month.
    for (const a of cashAccounts) {
      if ((a.kind !== "fd" && a.kind !== "rd") || !a.maturityDate) continue;
      const days = diffDays(a.maturityDate, today);
      if (days < 0 || days > 30) continue;
      const goal = a.goalId ? goalMap.get(a.goalId) : undefined;
      items.push({
        id: `att-deposit-${a.id}`,
        severity: "info",
        title: `${a.name} matures ${formatDate(a.maturityDate, "d MMM")}`,
        detail: `${formatAmount(a.maturityAmount ?? accountBalance(a.id, txns))} at maturity, unless you renew.${goal ? ` It is part of ${goal.name}.` : ""}`,
        date: a.maturityDate,
        ref: { kind: "account", id: a.id },
        action: "Open deposit",
      });
    }
    // Goals behind plan.
    for (const g of goals) {
      if (g.status !== "behind") continue;
      const { ratio, gap } = goalProgress(g.id);
      items.push({
        id: `att-goal-${g.id}`,
        severity: "info",
        title: `${g.name} is behind plan`,
        detail: `${Math.round(ratio * 100)}% funded, ${formatAmount(Math.max(0, gap))} to go by ${formatDate(g.targetDate, "MMM yyyy")}.`,
        ref: { kind: "goal", id: g.id },
        action: "Open goal",
      });
    }
    const order = { critical: 0, warning: 1, info: 2 };
    return items.sort((a, b) => order[a.severity] - order[b.severity]);
  }

  /* ── Names of linked records ── */

  function entityName(ref: EntityRef): string {
    switch (ref.kind) {
      case "account":
      case "card":
        return ledgerAccountName(ref.id);
      case "loan": {
        const l = loanMap.get(ref.id);
        return l ? `${l.name} · ${l.lender}` : ref.id;
      }
      case "holding":
        return holdingMap.get(ref.id)?.name ?? ref.id;
      case "asset":
        return assetMap.get(ref.id)?.name ?? ref.id;
      case "policy": {
        const p = policyMap.get(ref.id);
        return p ? `${p.insurer} ${p.name}` : ref.id;
      }
      case "goal":
        return goalMap.get(ref.id)?.name ?? ref.id;
      case "commitment": {
        // Attention items point at a bill; other links point at the commitment itself.
        const commitmentId = occurrenceMap.get(ref.id)?.commitmentId ?? ref.id;
        return commitmentMap.get(commitmentId)?.name ?? ref.id;
      }
      case "category":
        return getCategory(ref.id).name;
      case "transaction":
        return data.transactions.find((t) => t.id === ref.id)?.description ?? ref.id;
    }
  }

  /* ── Entering transactions ── */

  /** Accounts a draft of this kind can use. Income can't be paid into a credit card. */
  const draftAccountIds = (kind: TransactionKind) => ledgerAccountIds.filter((id) => kind !== "income" || !cardMap.has(id));

  const draftCategories = (kind: TransactionKind): Category[] =>
    categories.filter((c) => (kind === "income" ? c.group === "income" : c.group === "essentials" || c.group === "lifestyle"));

  const defaultCategory = (kind: TransactionKind) => draftCategories(kind)[0]?.id ?? "";

  /** A draft to start from: empty, prefilled, or an existing transaction to edit. */
  function transactionDraft(from: Partial<Transaction> = {}): TransactionDraft {
    const kind = draftKindOf(from);
    const accounts = draftAccountIds(kind);
    return {
      kind,
      amount: from.amount ? String(Math.abs(from.amount)) : "",
      date: from.date ?? today,
      description: from.description ?? "",
      categoryId: from.categoryId ?? defaultCategory(kind),
      accountId: from.accountId ?? accounts[0] ?? "",
      toAccountId: from.counterpartyId ?? accounts.find((id) => id !== (from.accountId ?? accounts[0])) ?? "",
      method: from.method ?? "UPI",
      note: from.note ?? "",
    };
  }

  /** Switch kind, replacing any choice the new kind doesn't allow. */
  function withDraftKind(draft: TransactionDraft, kind: TransactionKind): TransactionDraft {
    const accounts = draftAccountIds(kind);
    return {
      ...draft,
      kind,
      categoryId: defaultCategory(kind),
      accountId: accounts.includes(draft.accountId) ? draft.accountId : (accounts[0] ?? ""),
    };
  }

  /** The transaction a valid draft describes. A transfer goes in the first transfers category. */
  function planTransaction(draft: TransactionDraft): NewTransaction {
    const n = round2(Number(draft.amount.replace(/,/g, "")));
    const transfer = draft.kind === "transfer";
    return {
      date: draft.date,
      description: draft.description.trim() || `To ${ledgerAccountName(draft.toAccountId, { withMask: false })}`,
      amount: draft.kind === "income" ? n : -n,
      type: draft.kind,
      categoryId: transfer ? (categories.find((c) => c.group === "transfers")?.id ?? draft.categoryId) : draft.categoryId,
      accountId: draft.accountId,
      counterpartyId: transfer ? draft.toAccountId : undefined,
      method: draft.method,
      note: draft.note.trim() || undefined,
    };
  }

  return {
    ...data,
    today,
    month,
    daysLeftInMonth,
    ledgerStart,
    ledgerMonths,
    budgetMonths: ledgerMonths,
    calendarMonths,
    /** Nothing recorded yet: no accounts, cards, loans, holdings, assets or policies. */
    isEmpty: !cashAccounts.length && !cards.length && !loans.length && !holdings.length && !assets.length && !policies.length,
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
    ledgerAccountIds,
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
    monthlyTakeHome,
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
    daysFromToday: (date: ISODate) => diffDays(date, today),
    draftAccountIds,
    draftCategories,
    transactionDraft,
    withDraftKind,
    planTransaction,
  };
}

export type Workspace = ReturnType<typeof createWorkspace>;
export type CardStatus = ReturnType<Workspace["cardStatus"]>;
export type LoanStatus = ReturnType<Workspace["loanStatus"]>;

/** TYPE_GROUPS is re-exported for screens that group transactions the way the workspace does. */
export { TYPE_GROUPS };
