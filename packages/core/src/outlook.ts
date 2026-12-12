/**
 * What is likely to happen to your cash next (CONSTITUTION.md, Article 2):
 * the bills still to pay, the income that usually arrives, a projection of
 * spendable cash with three spending scenarios, what is safe to spend, and
 * accounts that may not cover their own debits. Pure.
 *
 * Projections are estimates, never promises. Every one says what it assumes,
 * and keeps confirmed amounts (bills on record) apart from estimated ones
 * (variable bills, usual income, everyday spending).
 */
import { addDays, daysInMonth, diffDays, monthOf, parts } from "./format";
import { dayIn, daysBetween, flowKind, median, monthWindow, recurredIn, recurringFlows, type RecurringFlow } from "./flows";
import type { Freshness } from "./freshness";
import type { CommitmentKind, EntityRef, ISODate, MonthKey, Transaction } from "./types";
import { monthRange, type Workspace } from "./workspace";

export type Certainty = "confirmed" | "estimated";
/** Where a bill is paid from: spendable cash, a card, cash held for a goal, or somewhere else (a deposit). */
export type PayFrom = "cash" | "card" | "reserve" | "other";

/** Liquid accounts you can spend from, and liquid accounts held for a goal (an emergency fund, say). */
export function cashPools(ws: Workspace) {
  const liquid = ws.cashAccounts.filter((a) => a.liquid);
  return {
    spendable: liquid.filter((a) => !a.goalId).map((a) => a.id),
    reserve: liquid.filter((a) => a.goalId).map((a) => a.id),
  };
}

/* ───────────── Obligations ───────────── */

export interface Obligation {
  occurrenceId: string;
  commitmentId: string;
  name: string;
  kind: CommitmentKind;
  date: ISODate;
  /** Days from today; negative once past. */
  days: number;
  amount: number;
  /**
   * "overdue": past its date, waiting for you to pay. "unconfirmed": on
   * autopay and past its date, but no debit is recorded. "due": yours to pay.
   * "scheduled": autopay will pay it.
   */
  status: "overdue" | "unconfirmed" | "due" | "scheduled";
  autopay: boolean;
  payFromId: string;
  payFrom: PayFrom;
  /** A variable bill, or a card bill before its statement, is an estimate. */
  certainty: Certainty;
  link?: EntityRef;
  /** No transaction is recorded on the paying account since this bill's date, so it may have been paid without a record. */
  recordsBehind: boolean;
}

export interface ExpectedFlow {
  key: string;
  kind: "income" | "transfer";
  label: string;
  date: ISODate;
  amount: number;
  accountId: string;
  counterpartyId?: string;
  /** "expected": usually arrives in the window. "missing": its usual day this month has passed and nothing is recorded. */
  state: "expected" | "missing";
  /** The months it was seen in, oldest first. */
  seen: MonthKey[];
}

export interface Total {
  count: number;
  amount: number;
}

export interface ObligationSchedule {
  /** Unpaid bills from 60 days back to `days` ahead, by date. */
  items: Obligation[];
  /** Income and regular transfers expected in the window, or missing this month. */
  flows: ExpectedFlow[];
  overdue: Total;
  unconfirmed: Total;
  /** Due in the next 7 days, then in days 8 to `days`. */
  week: Total;
  later: Total;
  /** Leaving spendable cash in the window, overdue and unconfirmed included. */
  cashOut: number;
  /** Charged to cards in the window: paid later, with the card bill. */
  onCards: number;
  incomeIn: number;
  spendable: number;
  /** How many times spendable cash covers what leaves it. Null when nothing does. */
  coverage: number | null;
  days: number;
}

const sum = (list: { amount: number }[]): Total => ({ count: list.length, amount: list.reduce((s, x) => s + x.amount, 0) });

/** The last complete months, newest last, that recurring flows and spending rates are read from. */
const recentMonths = (fresh: Freshness, n: number) => fresh.completeMonths.slice(-n);

/**
 * Income and regular transfers between your accounts that should happen from
 * `from` to `to`. One whose usual day this month passed more than three days
 * ago with nothing recorded is "missing".
 */
export function expectedFlows(ws: Workspace, txns: Transaction[], fresh: Freshness, to: ISODate): ExpectedFlow[] {
  const months = recentMonths(fresh, 3);
  const recurring: RecurringFlow[] = recurringFlows(txns, months);
  const out: ExpectedFlow[] = [];
  const grace = addDays(ws.today, -3);
  for (const flow of recurring) {
    for (const m of monthRange(monthOf(ws.today), monthOf(to))) {
      const date = dayIn(m, flow.day);
      if (date > to || recurredIn(flow, txns, m)) continue;
      const missing = date < grace;
      if (missing && m !== ws.month) continue;
      out.push({
        key: `${flow.key}|${m}`,
        kind: flow.kind,
        label: flow.label,
        date: missing || date >= ws.today ? date : ws.today,
        amount: flow.amount,
        accountId: flow.accountId,
        counterpartyId: flow.counterpartyId,
        state: missing ? "missing" : "expected",
        seen: flow.months,
      });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Bills not yet paid from 60 days back to `days` ahead, with income and transfers expected meanwhile. */
export function obligationSchedule(
  ws: Workspace,
  txns: Transaction[],
  paid: ReadonlySet<string>,
  fresh: Freshness,
  days = 30,
): ObligationSchedule {
  const today = ws.today;
  const end = addDays(today, days);
  const pools = cashPools(ws);
  const spendableSet = new Set(pools.spendable);
  const reserveSet = new Set(pools.reserve);
  const cardIds = new Set(ws.cards.map((c) => c.id));
  const statementDue = new Set(ws.statements.map((s) => `${s.cardId}|${s.due}`));
  const estimatedCard = new Set<string>();

  const items: Obligation[] = [];
  for (const o of ws.occurrences) {
    if (o.date > end || diffDays(today, o.date) > 60) continue;
    const bill = ws.billFor(o, txns, paid);
    if (bill.status === "paid" || bill.amount <= 0) continue;
    const c = ws.getCommitment(o.commitmentId);
    if (!c) continue;
    let amount = bill.amount;
    let certainty: Certainty = c.variable ? "estimated" : "confirmed";
    if (c.kind === "card" && c.link) {
      const stated = statementDue.has(`${c.link.id}|${o.date}`);
      certainty = stated ? "confirmed" : "estimated";
      // The first bill without a statement yet is at least what is already on the card and unbilled.
      if (!stated && !estimatedCard.has(c.link.id) && ws.getCard(c.link.id)) {
        estimatedCard.add(c.link.id);
        amount = Math.max(amount, ws.cardStatus(c.link.id, txns).unbilled);
      }
    }
    const status: Obligation["status"] = bill.status === "overdue" ? (c.autopay ? "unconfirmed" : "overdue") : bill.status === "due" ? "due" : "scheduled";
    const lastOnAccount = fresh.accountActivity[c.payFromId];
    items.push({
      occurrenceId: o.id,
      commitmentId: c.id,
      name: c.name,
      kind: c.kind,
      date: o.date,
      days: diffDays(o.date, today),
      amount,
      status,
      autopay: c.autopay,
      payFromId: c.payFromId,
      payFrom: spendableSet.has(c.payFromId) ? "cash" : cardIds.has(c.payFromId) ? "card" : reserveSet.has(c.payFromId) ? "reserve" : "other",
      certainty,
      link: c.link,
      recordsBehind: o.date < today && (!lastOnAccount || lastOnAccount < o.date),
    });
  }
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount));

  const flows = expectedFlows(ws, txns, fresh, end);
  const upcoming = items.filter((i) => i.days >= 0);
  const cash = items.filter((i) => i.payFrom === "cash");
  const spendable = pools.spendable.reduce((s, id) => s + ws.accountBalance(id, txns), 0);
  const cashOut = cash.reduce((s, i) => s + i.amount, 0);
  return {
    items,
    flows,
    overdue: sum(items.filter((i) => i.status === "overdue")),
    unconfirmed: sum(items.filter((i) => i.status === "unconfirmed")),
    week: sum(upcoming.filter((i) => i.days <= 7)),
    later: sum(upcoming.filter((i) => i.days > 7)),
    cashOut,
    onCards: items.filter((i) => i.payFrom === "card").reduce((s, i) => s + i.amount, 0),
    incomeIn: flows.filter((f) => f.kind === "income" && f.state === "expected" && spendableSet.has(f.accountId)).reduce((s, f) => s + f.amount, 0),
    spendable,
    coverage: cashOut > 0 ? spendable / cashOut : null,
    days,
  };
}

/* ───────────── Everyday spending rate ───────────── */

export interface SpendRate {
  /** Rupees a day: an optimistic, a usual and a cautious pace. */
  low: number;
  expected: number;
  high: number;
  /** "history": complete months. "this-month": only this month so far. "none": nothing to go on. */
  basis: "history" | "this-month" | "none";
  months: MonthKey[];
}

/** Spending not tied to a bill (bills are counted from their own dates), per day of a span. */
function everydaySpend(txns: Transaction[], from: ISODate, to: ISODate): number {
  let total = 0;
  for (const t of txns) {
    if (t.date < from || t.date > to || t.commitmentId || flowKind(t) !== "spending") continue;
    total -= t.amount;
  }
  return Math.max(0, total);
}

/**
 * How fast everyday spending runs, from up to six complete months: the
 * median month is usual, the quieter quarter optimistic, and the busiest
 * month, or this month if it is running faster, cautious.
 */
export function spendRate(ws: Workspace, txns: Transaction[], fresh: Freshness): SpendRate {
  const months = recentMonths(fresh, 6);
  // Records may start partway through the month: count only the days they cover.
  const monthStart = ws.ledgerStart > `${ws.month}-01` ? ws.ledgerStart : `${ws.month}-01`;
  const elapsed = fresh.through >= monthStart ? diffDays(fresh.through, monthStart) + 1 : 0;
  const spent = elapsed >= 7 ? everydaySpend(txns, monthStart, fresh.through) : 0;
  const thisMonth = elapsed >= 7 && spent > 0 ? spent / elapsed : null;
  if (!months.length) {
    if (thisMonth === null) return { low: 0, expected: 0, high: 0, basis: "none", months: [] };
    return { low: thisMonth * 0.8, expected: thisMonth, high: thisMonth * 1.25, basis: "this-month", months: [] };
  }
  const rates = months
    .map((m) => {
      const w = monthWindow(m);
      const { y, m: mm } = parts(w.from);
      return everydaySpend(txns, w.from, w.to) / daysInMonth(y, mm);
    })
    .sort((a, b) => a - b);
  const expected = median(rates) ?? 0;
  const low = rates.length >= 4 ? rates[Math.floor(rates.length / 4)] : rates[0];
  const high = Math.max(rates[rates.length - 1], thisMonth ?? 0);
  return { low, expected, high, basis: "history", months };
}

/* ───────────── Projection ───────────── */

export interface CashEvent {
  date: ISODate;
  /** Signed, for spendable cash. */
  amount: number;
  label: string;
  certainty: Certainty;
  kind: "bill" | "income" | "transfer";
  occurrenceId?: string;
  /** Past its date and still counted: it leaves cash today. */
  pastDue?: boolean;
  /** For a bill already past its date: the day it was due. `date` is today, when it is counted as leaving. */
  dueOn?: ISODate;
}

export interface ProjectionPoint {
  date: ISODate;
  /** Only bills, income and transfers: if nothing else were spent. */
  committed: number;
  expected: number;
  /** Cautious: spending at the busiest recent pace. */
  low: number;
  /** Optimistic: spending at a quiet month's pace. */
  high: number;
}

export interface Projection {
  from: ISODate;
  to: ISODate;
  monthEnd: ISODate;
  opening: number;
  points: ProjectionPoint[];
  events: CashEvent[];
  rate: SpendRate;
  atMonthEnd: ProjectionPoint;
  atEnd: ProjectionPoint;
  /** The lowest point of the cautious path. */
  lowest: { date: ISODate; value: number };
  /** The first day the cautious path goes below zero. */
  shortfall: { date: ISODate; amount: number } | null;
  confidence: "high" | "medium" | "low";
  assumptions: string[];
}

/**
 * Spendable cash, day by day, from today for `days` days. Bills paid from
 * spendable cash leave on their date (overdue and unconfirmed ones today),
 * usual income and transfers arrive on their usual day, and everyday spending
 * runs at three paces. Card spending counts on the day it happens, not when
 * the card bill is paid, which errs on the cautious side; bills already on a
 * card leave cash with the card bill.
 */
export function cashProjection(ws: Workspace, txns: Transaction[], schedule: ObligationSchedule, fresh: Freshness, days = 30): Projection {
  const today = ws.today;
  const to = addDays(today, days);
  const { y, m } = parts(today);
  const monthEnd = `${ws.month}-${String(daysInMonth(y, m)).padStart(2, "0")}`;
  const pools = cashPools(ws);
  const spendable = new Set(pools.spendable);

  const events: CashEvent[] = [];
  for (const o of schedule.items) {
    if (o.payFrom !== "cash") continue;
    events.push({ date: o.date < today ? today : o.date, amount: -o.amount, label: o.name, certainty: o.certainty, kind: "bill", occurrenceId: o.occurrenceId, pastDue: o.date < today, dueOn: o.date < today ? o.date : undefined });
  }
  for (const f of schedule.flows) {
    if (f.state !== "expected") continue;
    const into = f.kind === "income" ? spendable.has(f.accountId) : Boolean(f.counterpartyId && spendable.has(f.counterpartyId));
    const outOf = f.kind === "transfer" && spendable.has(f.accountId);
    // Transfers between two spendable accounts change nothing here.
    const amount = (into ? f.amount : 0) - (outOf ? f.amount : 0);
    if (!amount) continue;
    events.push({ date: f.date, amount, label: f.label, certainty: "estimated", kind: f.kind });
  }
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount));

  const opening = schedule.spendable;
  const rate = spendRate(ws, txns, fresh);
  const byDay = new Map<ISODate, number>();
  for (const e of events) byDay.set(e.date, (byDay.get(e.date) ?? 0) + e.amount);

  const points: ProjectionPoint[] = [];
  let committed = opening;
  let n = 0;
  for (const date of daysBetween(today, to)) {
    committed += byDay.get(date) ?? 0;
    // Today's spending is already in the balance; estimates start tomorrow.
    points.push({ date, committed, expected: committed - rate.expected * n, low: committed - rate.high * n, high: committed - rate.low * n });
    n += 1;
  }
  const at = (date: ISODate) => points.find((p) => p.date === date) ?? points[points.length - 1];
  const lowest = points.reduce((a, p) => (p.low < a.low ? p : a), points[0]);
  const firstShort = points.find((p) => p.low < 0);

  const assumptions: string[] = [];
  const income = schedule.flows.filter((f) => f.kind === "income" && f.state === "expected");
  const missing = schedule.flows.filter((f) => f.kind === "income" && f.state === "missing");
  if (rate.basis === "history") assumptions.push(`Everyday spending follows your last ${rate.months.length} complete month${rate.months.length === 1 ? "" : "s"}.`);
  else if (rate.basis === "this-month") assumptions.push("Everyday spending follows this month so far; there are no complete months to compare yet.");
  else assumptions.push("There is no spending history yet, so only bills are counted.");
  if (!ws.commitments.length) assumptions.push("No bills or EMIs are recorded yet, so none are counted.");
  assumptions.push(income.length ? "Income arrives on its usual day, at its latest amount." : "No regular income is recognised yet, so none is counted.");
  if (missing.length) assumptions.push("Income whose usual day has passed without a record is left out.");
  if (schedule.items.some((o) => o.status === "unconfirmed" && o.payFrom === "cash")) assumptions.push("Autopay bills past their date with no debit recorded are counted as leaving today.");
  assumptions.push("Card purchases count when they happen; bills already on a card leave cash on the card's due date.");
  if (pools.reserve.length) assumptions.push("Accounts held for a goal are left out of spendable cash.");

  const confidence: Projection["confidence"] =
    fresh.state === "stale" || rate.basis === "none" || rate.basis === "this-month"
      ? "low"
      : rate.months.length < 3 || fresh.state === "lagging" || !ws.commitments.length
        ? "medium"
        : "high";

  return {
    from: today,
    to,
    monthEnd,
    opening,
    points,
    events,
    rate,
    atMonthEnd: at(monthEnd),
    atEnd: points[points.length - 1],
    lowest: { date: lowest.date, value: lowest.low },
    shortfall: firstShort ? { date: firstShort.date, amount: -firstShort.low } : null,
    confidence,
    assumptions,
  };
}

/* ───────────── Safe to spend ───────────── */

export interface SafeToSpend {
  amount: number;
  /** The day it lasts until: the next usual income, or the end of the month. */
  through: ISODate;
  basis: "income" | "month-end";
  days: number;
  perDay: number | null;
  spendable: number;
  /** Bills, EMIs, SIPs and transfers out of spendable cash until `through`, overdue ones included. */
  held: number;
  heldItems: { label: string; date: ISODate; amount: number; occurrenceId?: string; pastDue?: boolean }[];
  income?: { label: string; date: ISODate; amount: number };
}

/**
 * What you can spend until money next comes in: spendable cash less every
 * bill, EMI, SIP and transfer that must leave it before then. Cash held for a
 * goal is not spendable. Everyday spending is what this figure is for, so it
 * isn't taken off.
 */
export function safeToSpend(ws: Workspace, schedule: ObligationSchedule, projection: Projection): SafeToSpend {
  const pools = cashPools(ws);
  const spendable = new Set(pools.spendable);
  const income = schedule.flows.find((f) => f.kind === "income" && f.state === "expected" && f.date > ws.today && spendable.has(f.accountId));
  const fallback = projection.monthEnd > ws.today ? projection.monthEnd : projection.to;
  const through = income?.date ?? fallback;
  const heldItems = projection.events
    .filter((e) => e.amount < 0 && e.date <= through)
    .map((e) => ({ label: e.label, date: e.dueOn ?? e.date, amount: -e.amount, occurrenceId: e.occurrenceId, pastDue: e.pastDue }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount));
  const held = heldItems.reduce((s, e) => s + e.amount, 0);
  const amount = schedule.spendable - held;
  const days = Math.max(1, diffDays(through, ws.today));
  return {
    amount,
    through,
    basis: income ? "income" : "month-end",
    days,
    perDay: amount > 0 ? amount / days : null,
    spendable: schedule.spendable,
    held,
    heldItems,
    income: income ? { label: income.label, date: income.date, amount: income.amount } : undefined,
  };
}

/* ───────────── Accounts that may not cover their own debits ───────────── */

export interface AccountRisk {
  accountId: string;
  /** The first day its balance would go below zero. */
  date: ISODate;
  shortBy: number;
  balance: number;
  /** What leaves it in the window. */
  outgoing: number;
  bills: string[];
}

/**
 * Each liquid account, on its own: its balance, plus the income and regular
 * transfers that usually arrive in it, less the bills and transfers paid from
 * it, day by day. An account can run dry while the total looks fine; then an
 * auto-debit bounces. Everyday spending isn't assigned to an account here.
 */
export function accountRisks(ws: Workspace, txns: Transaction[], schedule: ObligationSchedule): AccountRisk[] {
  const out: AccountRisk[] = [];
  for (const a of ws.cashAccounts.filter((x) => x.liquid)) {
    const moves: { date: ISODate; amount: number; label?: string }[] = [];
    for (const o of schedule.items) if (o.payFromId === a.id) moves.push({ date: o.date < ws.today ? ws.today : o.date, amount: -o.amount, label: o.name });
    for (const f of schedule.flows) {
      if (f.state !== "expected") continue;
      if (f.kind === "income" && f.accountId === a.id) moves.push({ date: f.date, amount: f.amount });
      if (f.kind === "transfer" && f.counterpartyId === a.id) moves.push({ date: f.date, amount: f.amount });
      if (f.kind === "transfer" && f.accountId === a.id) moves.push({ date: f.date, amount: -f.amount, label: f.label });
    }
    if (!moves.some((m) => m.amount < 0)) continue;
    // Money in on a day counts before money out on it.
    moves.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : y.amount - x.amount));
    const balance = ws.accountBalance(a.id, txns);
    let running = balance;
    let low = balance;
    let first: ISODate | undefined;
    for (const m of moves) {
      running += m.amount;
      if (running < low) low = running;
      if (running < 0 && !first) first = m.date;
    }
    if (!first) continue;
    out.push({
      accountId: a.id,
      date: first,
      shortBy: -low,
      balance,
      outgoing: moves.filter((m) => m.amount < 0).reduce((s, m) => s - m.amount, 0),
      bills: moves.filter((m) => m.amount < 0 && m.label).map((m) => m.label!),
    });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}
