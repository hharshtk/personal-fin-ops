/**
 * Money in and money out over a span of days, read the same way by the
 * overview, the briefing, insights and reports (CONSTITUTION.md, Article 2).
 * Pure: dates are parameters, nothing reads the clock.
 *
 * One definition for every figure:
 * - Income: salary, other income, dividends and interest. A refund is not
 *   income; it reduces spending in its category.
 * - Spending: expenses less refunds, on any account or card, counted on the
 *   day of the purchase. A card bill payment moves money between your own
 *   accounts, so it never counts a second time.
 * - Loan repayments (EMIs): split with each loan's schedule into interest, a
 *   cost, and principal, which repays debt.
 * - Invested: money put into investments, deposits and assets, less what was
 *   taken out.
 * - Internal: transfers between your own accounts, card bill payments and cash
 *   withdrawals. Never money in or out.
 * - Net cash flow: income − spending − EMIs − invested. What your cash gained.
 * - Saved: income − spending − loan interest. Investing and repaying principal
 *   count as saving, because they keep their value.
 * - Savings rate: saved ÷ income. Unknown (null) when there is no income.
 */
import { addDays, daysInMonth, diffDays, monthOf, parts } from "./format";
import type { ISODate, Loan, MonthKey, ScheduleRow, Transaction } from "./types";

/** The definitions above, for any screen that explains a figure. */
export const FLOW_DEFINITIONS = {
  income: "Salary, other income, dividends and interest. A refund is not income; it reduces spending.",
  spending: "Expenses less refunds, on any account or card, counted on the day of the purchase. Paying a card bill is not spending again.",
  emi: "Loan repayments, split by each loan's schedule into interest, a cost, and principal, which repays debt.",
  invested: "Money put into investments, deposits and assets, less what was taken out.",
  internal: "Transfers between your own accounts, card bill payments and cash withdrawals. Never money in or out.",
  netCashFlow: "Income less spending, EMIs and money invested: what your cash gained or lost.",
  saved: "Income less spending and loan interest. Investing and repaying principal count as saving, because they keep their value.",
  savingsRate: "Saved as a share of income. Unknown when there is no income.",
} as const;

export type FlowKind = "income" | "spending" | "debt" | "investing" | "internal";

/** What a transaction is for money-in and money-out figures. A type this version doesn't know reads as internal, so it never inflates a figure (Article 5). */
export function flowKind(t: Pick<Transaction, "type">): FlowKind {
  switch (t.type) {
    case "income":
    case "dividend":
    case "interest":
      return "income";
    case "expense":
    case "refund":
      return "spending";
    case "emi":
      return "debt";
    case "investment":
      return "investing";
    default:
      return "internal";
  }
}

/** A span of days, both ends included. */
export interface DayWindow {
  from: ISODate;
  to: ISODate;
}

export const windowDays = (w: DayWindow) => Math.max(0, diffDays(w.to, w.from) + 1);
const inWindow = (date: ISODate, w: DayWindow) => date >= w.from && date <= w.to;

/** The interest part of a loan repayment. */
export type InterestOf = (t: Transaction) => number;

/**
 * Splits each EMI with its loan's schedule: the interest of the installment
 * due that month. A repayment linked to no known loan counts as interest in
 * full, so the savings rate never looks better than it is.
 */
export function interestResolver(loans: readonly Loan[], schedule: (loanId: string) => ScheduleRow[]): InterestOf {
  const interest = new Map<string, number>();
  for (const loan of loans) for (const row of schedule(loan.id)) interest.set(`${loan.id}|${monthOf(row.date)}`, row.interest);
  return (t) => {
    if (t.type !== "emi") return 0;
    const paid = Math.max(0, -t.amount);
    const scheduled = t.link?.kind === "loan" ? interest.get(`${t.link.id}|${monthOf(t.date)}`) : undefined;
    return scheduled === undefined ? paid : Math.min(paid, scheduled);
  };
}

export interface Flows {
  income: number;
  spending: number;
  /** Loan repayments, interest and principal together. */
  emi: number;
  interest: number;
  invested: number;
  netCashFlow: number;
  saved: number;
  /** Null without income: a rate of nothing is unknown, not zero. */
  savingsRate: number | null;
  /** Transactions counted, and how many of those are still pending. */
  count: number;
  pending: number;
}

/** Money in and out between two dates. */
export function flowsIn(txns: readonly Transaction[], w: DayWindow, interestOf: InterestOf): Flows {
  let income = 0,
    spending = 0,
    emi = 0,
    interest = 0,
    invested = 0,
    count = 0,
    pending = 0;
  for (const t of txns) {
    if (!inWindow(t.date, w)) continue;
    const kind = flowKind(t);
    if (kind === "internal") continue;
    count += 1;
    if (t.status === "pending") pending += 1;
    if (kind === "income") income += t.amount;
    else if (kind === "spending") spending -= t.amount;
    else if (kind === "debt") {
      emi -= t.amount;
      interest += interestOf(t);
    } else invested -= t.amount;
  }
  const saved = income - spending - interest;
  return {
    income,
    spending,
    emi,
    interest,
    invested,
    netCashFlow: income - spending - emi - invested,
    saved,
    savingsRate: income > 0 ? saved / income : null,
    count,
    pending,
  };
}

/** The average of several spans' flows, field by field. Null with no spans. */
export function averageFlows(list: Flows[]): Flows | null {
  if (!list.length) return null;
  const avg = (pick: (f: Flows) => number) => list.reduce((s, f) => s + pick(f), 0) / list.length;
  const income = avg((f) => f.income);
  const saved = avg((f) => f.saved);
  return {
    income,
    spending: avg((f) => f.spending),
    emi: avg((f) => f.emi),
    interest: avg((f) => f.interest),
    invested: avg((f) => f.invested),
    netCashFlow: avg((f) => f.netCashFlow),
    saved,
    savingsRate: income > 0 ? saved / income : null,
    count: avg((f) => f.count),
    pending: 0,
  };
}

/* ───────────── Comparable spans ───────────── */

/**
 * The same days at the start of earlier months: day 1 to day `n` of each, so
 * a month so far is never compared with a whole month. `n` is clamped to each
 * month's length.
 */
export function sameElapsedWindows(elapsedDays: number, months: readonly MonthKey[]): DayWindow[] {
  return months.map((m) => {
    const { y, m: mm } = parts(`${m}-01`);
    const last = Math.min(elapsedDays, daysInMonth(y, mm));
    return { from: `${m}-01`, to: `${m}-${String(last).padStart(2, "0")}` };
  });
}

/** A whole month as a span. */
export function monthWindow(m: MonthKey): DayWindow {
  const { y, m: mm } = parts(`${m}-01`);
  return { from: `${m}-01`, to: `${m}-${String(daysInMonth(y, mm)).padStart(2, "0")}` };
}

/* ───────────── Merchants ───────────── */

/**
 * The merchant a description names, for grouping: the part before " · ",
 * lower case, without "refund" or order numbers. "Amazon refund · order 408"
 * and "Amazon" are the same merchant.
 */
export function merchantKey(description: string): string {
  const head = description.split(" · ")[0];
  const key = head
    .toLowerCase()
    .replace(/\b(refund|reversal|order|invoice|txn)\b.*$/, "")
    .replace(/[#][\w-]+/g, "")
    .replace(/[^a-z0-9&' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return key || description.trim().toLowerCase();
}

/** How a merchant reads in a list: the description before " · ", without "refund". */
export function merchantLabel(description: string): string {
  return description.split(" · ")[0].replace(/\s+(refund|reversal)\b.*$/i, "").trim() || description;
}

/* ───────────── Grouped spending ───────────── */

export interface SpendLine {
  key: string;
  label: string;
  amount: number;
  count: number;
  /** Transaction ids, newest first, so a figure can list what made it. */
  txnIds: string[];
}

/** Spending between two dates grouped by `keyOf`, largest first. Refunds net against their group. */
export function spendingBy(
  txns: readonly Transaction[],
  w: DayWindow,
  keyOf: (t: Transaction) => string,
  labelOf: (t: Transaction, key: string) => string = (_t, key) => key,
): SpendLine[] {
  const lines = new Map<string, SpendLine>();
  for (const t of txns) {
    if (flowKind(t) !== "spending" || !inWindow(t.date, w)) continue;
    const key = keyOf(t);
    let line = lines.get(key);
    if (!line) {
      line = { key, label: labelOf(t, key), amount: 0, count: 0, txnIds: [] };
      lines.set(key, line);
    }
    line.amount -= t.amount;
    line.count += 1;
    line.txnIds.push(t.id);
  }
  return [...lines.values()].sort((a, b) => b.amount - a.amount);
}

/** Spending each day of a month, cumulative from the 1st. Days after `through` are null: not yet known. */
export function cumulativeSpending(txns: readonly Transaction[], m: MonthKey, through: ISODate): (number | null)[] {
  const { y, m: mm } = parts(`${m}-01`);
  const days = daysInMonth(y, mm);
  const daily = Array<number>(days).fill(0);
  for (const t of txns) {
    if (flowKind(t) !== "spending" || monthOf(t.date) !== m || t.date > through) continue;
    daily[parts(t.date).d - 1] -= t.amount;
  }
  const out: (number | null)[] = [];
  let sum = 0;
  for (let d = 1; d <= days; d++) {
    const date = `${m}-${String(d).padStart(2, "0")}`;
    sum += daily[d - 1];
    out.push(date <= through ? sum : null);
  }
  return out;
}

/* ───────────── Recurring flows ───────────── */

export interface RecurringFlow {
  key: string;
  /** "income" into `accountId`, or a regular "transfer" from `accountId` to `counterpartyId`. */
  kind: "income" | "transfer";
  label: string;
  accountId: string;
  counterpartyId?: string;
  /** Usual day of the month. */
  day: number;
  /** The latest amount, positive. */
  amount: number;
  months: MonthKey[];
  lastDate: ISODate;
}

/**
 * Money that arrives or moves every month: the same income, or the same
 * transfer between two of your accounts, in every one of `months` (at least
 * two), within a few days of the same date. Payments of a commitment are left
 * out: their bills already say when they fall due.
 */
export function recurringFlows(txns: readonly Transaction[], months: readonly MonthKey[]): RecurringFlow[] {
  if (months.length < 2) return [];
  const wanted = new Set(months);
  const groups = new Map<string, Transaction[]>();
  for (const t of txns) {
    if (t.commitmentId || !wanted.has(monthOf(t.date))) continue;
    const isIncome = t.type === "income" && t.amount > 0;
    const isTransfer = t.type === "transfer" && t.amount < 0 && Boolean(t.counterpartyId);
    if (!isIncome && !isTransfer) continue;
    const key = isIncome ? `income|${t.accountId}|${merchantKey(t.description)}` : `transfer|${t.accountId}|${t.counterpartyId}|${merchantKey(t.description)}`;
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }
  const out: RecurringFlow[] = [];
  for (const [key, list] of groups) {
    const seen = new Set(list.map((t) => monthOf(t.date)));
    if (seen.size < months.length) continue;
    const days = list.map((t) => parts(t.date).d).sort((a, b) => a - b);
    if (days[days.length - 1] - days[0] > 6) continue;
    const latest = list.reduce((a, b) => (b.date > a.date ? b : a));
    out.push({
      key,
      kind: key.startsWith("income") ? "income" : "transfer",
      label: merchantLabel(latest.description),
      accountId: latest.accountId,
      counterpartyId: latest.counterpartyId,
      day: days[Math.floor(days.length / 2)],
      amount: Math.abs(latest.amount),
      months: [...seen].sort(),
      lastDate: latest.date,
    });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

/** Whether a recurring flow has already happened in month `m`. */
export function recurredIn(flow: RecurringFlow, txns: readonly Transaction[], m: MonthKey): Transaction | undefined {
  return txns.find((t) => {
    if (monthOf(t.date) !== m || t.accountId !== flow.accountId || t.commitmentId) return false;
    if (flow.kind === "income") return t.type === "income" && t.amount > 0 && merchantKey(t.description) === flow.key.split("|")[2];
    return t.type === "transfer" && t.counterpartyId === flow.counterpartyId && merchantKey(t.description) === flow.key.split("|")[3];
  });
}

/** The date a monthly flow falls on in month `m`, clamped to the month's length. */
export function dayIn(m: MonthKey, day: number): ISODate {
  const { y, m: mm } = parts(`${m}-01`);
  return `${m}-${String(Math.min(day, daysInMonth(y, mm))).padStart(2, "0")}`;
}

/** Every date from `from` to `to`, inclusive. */
export function daysBetween(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The middle value; the mean of the two middle ones for an even count. Null for none. */
export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
