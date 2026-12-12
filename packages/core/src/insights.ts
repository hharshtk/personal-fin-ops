/**
 * The attention layer (CONSTITUTION.md, Article 2): what in your records needs
 * you now, what is at risk, and what is an opportunity. Each insight carries
 * its evidence, the money at stake, how soon it matters and how sure we are,
 * and one action. Related findings with one cause are merged, so one event
 * never shows up as five warnings.
 *
 * Every figure here comes from the records. Wording is plain and states what
 * is known; nothing is guessed or invented. Pure: the screens, a future
 * notification job and reports can all call it.
 */
import { addDays, daysInMonth, diffDays, formatBrief, formatDate, formatMonth, formatPct, monthOf, monthsBetween, ordinal, parts, type NumberSystem } from "./format";
import { flowsIn, merchantKey, merchantLabel, median, monthWindow, type InterestOf } from "./flows";
import type { Freshness } from "./freshness";
import { cashPools, type AccountRisk, type Obligation, type ObligationSchedule, type Projection, type SafeToSpend } from "./outlook";
import { isOneOff, type SpendingView } from "./spending";
import type { EntityRef, ISODate, MonthKey, Transaction } from "./types";
import type { NetWorthMovement } from "./wealth";
import type { Workspace } from "./workspace";

/* ───────────── Shapes ───────────── */

export type InsightSeverity = "critical" | "warning" | "info" | "opportunity" | "positive";
/** Which of the overview's five questions it answers. */
export type InsightQuestion = "position" | "movement" | "attention" | "outlook" | "progress";

/** A figure or panel that explains itself further. */
export type ExplainTopic =
  | "net-worth"
  | "liquid"
  | "safe-to-spend"
  | "income"
  | "spending"
  | "cash-flow"
  | "savings-rate"
  | "outlook"
  | "obligations"
  | "freshness"
  | "insight"
  | "merchant";

/** Where an insight, a briefing figure or a panel leads. Serializable, so any client can follow it. */
export type DrillTarget =
  | { kind: "inspect"; ref: EntityRef }
  | { kind: "explain"; topic: ExplainTopic; key?: string }
  /** The transactions list, filtered: the same parameters `/transactions` reads. */
  | { kind: "transactions"; filter: { category?: string; q?: string; account?: string; period?: string; from?: ISODate; to?: ISODate; type?: string } }
  | { kind: "page"; href: string }
  | { kind: "new-transaction" }
  | { kind: "add-record"; collection: "commitments"; preset: Record<string, string> };

export interface InsightAction {
  label: string;
  target: DrillTarget;
  /** Records the payment of this bill through the ordinary command, with Undo. */
  pay?: string;
}

export interface Insight {
  /** Stable while the facts behind it stay the same, so a dismissal or snooze sticks to them. */
  id: string;
  kind: string;
  question: InsightQuestion;
  severity: InsightSeverity;
  headline: string;
  /** Facts from the records that support the headline. */
  evidence: string[];
  /** How this compares with what is usual for you. */
  context?: string;
  /** Money at stake. */
  impact?: number;
  date?: ISODate;
  /** Days from today to `date`; negative once past. */
  days?: number;
  /** 0 to 1: how sure the records let us be. */
  confidence: number;
  /** Higher matters more: severity, urgency and money at stake, weighed by confidence. */
  score: number;
  action: InsightAction;
  secondary?: InsightAction;
  refs: EntityRef[];
  txnIds?: string[];
  occurrenceIds?: string[];
  /** Insights with one root are one event; they merge. */
  root: string;
  allow: { dismiss: boolean; snooze: boolean; acknowledge: boolean };
  /** Other findings folded into this one. */
  merged?: number;
}

type Draft = Omit<Insight, "score">;

export interface InsightContext {
  ws: Workspace;
  txns: Transaction[];
  fresh: Freshness;
  schedule: ObligationSchedule;
  projection: Projection;
  safe: SafeToSpend;
  risks: AccountRisk[];
  /** This month so far against the same days of recent months, when this month has records. */
  month: SpendingView | null;
  monthComparison: MonthKey[];
  movement: NetWorthMovement;
  /** Usual monthly income, for weighing amounts. Zero when unknown. */
  income: number;
  interestOf: InterestOf;
  prefs: { numberSystem: NumberSystem; billReminderDays: number; budgetAlertAt: number };
}

/* ───────────── Wording helpers ───────────── */

function words(c: InsightContext) {
  const system = c.prefs.numberSystem;
  return {
    m: (v: number) => formatBrief(v, system),
    d: (iso: ISODate) => formatDate(iso, "d MMM").replace(/^0/, ""),
    when: (iso: ISODate) => {
      const n = diffDays(iso, c.ws.today);
      if (n === 0) return "today";
      if (n === 1) return "tomorrow";
      if (n === -1) return "yesterday";
      return n > 0 ? `in ${n} days` : `${-n} days ago`;
    },
    n: (count: number, noun: string, plural = `${noun}s`) => `${count} ${count === 1 ? noun : plural}`,
    list: (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`),
  };
}

/** A short, stable fingerprint for a set of ids. */
function hash(parts: string[]): string {
  let h = 5381;
  for (const ch of parts.join("|")) h = ((h << 5) + h + ch.charCodeAt(0)) | 0;
  return (h >>> 0).toString(36);
}

const ALLOW_ALL = { dismiss: true, snooze: true, acknowledge: true };
const NO_DISMISS = { dismiss: false, snooze: true, acknowledge: true };

/* ───────────── Detectors ───────────── */

/** Records that are behind, prices that are old, month-ends that are missing: one cause, one insight. */
function dataHealth(c: InsightContext): Draft[] {
  const { fresh, ws } = c;
  const w = words(c);
  const evidence: string[] = [];
  let headline = "";
  let severity: InsightSeverity = "info";
  const unconfirmed = c.schedule.items.filter((o) => o.status === "unconfirmed" && o.recordsBehind);
  const behind = c.schedule.items.filter((o) => o.status === "overdue" && o.recordsBehind);
  const missingIncome = c.schedule.flows.filter((f) => f.kind === "income" && f.state === "missing");
  const behindRecords = (fresh.state === "stale" || fresh.state === "lagging") && fresh.lastActivity;

  if (behindRecords) {
    headline = `No transactions recorded since ${w.d(fresh.lastActivity!)}`;
    severity = fresh.state === "stale" ? "warning" : "info";
    const thisMonthEmpty = fresh.lastActivity! < `${ws.month}-01`;
    evidence.push(
      `${fresh.daysSince} days have no records, so balances are as of ${w.d(fresh.lastActivity!)} and ${thisMonthEmpty ? `${formatMonth(ws.month, "MMMM")} has no figures yet` : `${formatMonth(ws.month, "MMMM")}'s figures are incomplete`}.`,
    );
  }
  if (unconfirmed.length) {
    evidence.push(`${w.n(unconfirmed.length, "autopay bill")} (${w.m(unconfirmed.reduce((s, o) => s + o.amount, 0))}) fell due since then with no debit recorded. They have most likely been paid.`);
  }
  if (behind.length) evidence.push(`No payment is recorded for ${w.n(behind.length, "bill")} you pay yourself, either. They are listed separately in case they are still unpaid.`);
  for (const f of missingIncome) {
    evidence.push(`${f.label} usually arrives on the ${ordinal(parts(f.date).d)} and isn't recorded for ${formatMonth(ws.month, "MMMM")}, so it is left out of the outlook.`);
    if (!headline) headline = `${f.label} for ${formatMonth(ws.month, "MMMM")} isn't recorded`;
  }
  if (fresh.valuations.stale) {
    evidence.push(`Prices for ${w.n(fresh.valuations.stale, "holding")} worth ${w.m(fresh.valuations.value)} are as of ${w.d(fresh.valuations.oldest!)}.`);
    if (!headline) headline = `Investment prices are ${diffDays(ws.today, fresh.valuations.oldest!)} days old`;
  }
  if (fresh.missingSnapshots.length && fresh.lastSnapshot) {
    const months = fresh.missingSnapshots.map((m) => formatMonth(m, "MMMM"));
    evidence.push(`No month-end net worth is recorded for ${w.list(months)}, so changes are measured from ${w.d(monthWindow(fresh.lastSnapshot).to)}.`);
    if (!headline) headline = `No month-end net worth for ${w.list(months)}`;
  }
  const unexplained = c.movement.drivers?.find((d) => d.key === "unexplained");
  if (behindRecords && unexplained && Math.abs(unexplained.amount) >= 25000) {
    evidence.push(`${w.m(Math.abs(unexplained.amount))} of the net worth change isn't explained by your records.`);
  }
  if (!headline) return [];
  return [
    {
      id: `data:${fresh.lastActivity ?? "none"}:${fresh.valuations.oldest ?? ""}:${fresh.missingSnapshots.join(",")}`,
      kind: "data-health",
      question: "position",
      severity,
      headline,
      evidence,
      impact: unconfirmed.reduce((s, o) => s + o.amount, 0) || undefined,
      date: fresh.lastActivity,
      days: fresh.lastActivity ? diffDays(fresh.lastActivity, ws.today) : undefined,
      confidence: 1,
      action: { label: "See what's missing", target: { kind: "explain", topic: "freshness" } },
      secondary: { label: "Add a transaction", target: { kind: "new-transaction" } },
      refs: [],
      occurrenceIds: unconfirmed.map((o) => o.occurrenceId),
      root: "data",
      allow: NO_DISMISS,
    },
  ];
}

function payerNote(c: InsightContext, o: Obligation): string {
  const w = words(c);
  const name = c.ws.ledgerAccountShort(o.payFromId);
  if (o.recordsBehind) {
    const last = c.fresh.accountActivity[o.payFromId];
    return `No payment is recorded${last ? `, and ${name}'s records end ${w.d(last)}` : ""}. If you've paid it, record the payment.`;
  }
  if (o.payFrom === "card") return `It is charged to ${name}.`;
  const bal = c.ws.getAccount(o.payFromId) ? c.ws.accountBalance(o.payFromId, c.txns) : undefined;
  return `Pays from ${name}${bal !== undefined ? ` (${w.m(bal)} there)` : ""}.`;
}

/** Bills past their date that are yours to pay. Card bills stand alone: interest and late fees follow them. */
function overdueBills(c: InsightContext): Draft[] {
  const w = words(c);
  const out: Draft[] = [];
  const overdue = c.schedule.items.filter((o) => o.status === "overdue");
  for (const o of overdue.filter((x) => x.kind === "card" && x.link)) {
    const cardId = o.link!.id;
    const status = c.ws.getCard(cardId) ? c.ws.cardStatus(cardId, c.txns) : undefined;
    const evidence = [`${w.m(o.amount)} was due ${w.d(o.date)}, ${w.when(o.date)}.`, payerNote(c, o)];
    evidence.push("Until a card bill is paid in full, the issuer charges interest on new purchases as well, plus a late fee.");
    if (status && status.utilization > 0.3) evidence.push(`The card is ${Math.round(status.utilization * 100)}% used: ${w.m(status.outstanding)} of a ${w.m(status.card.limit)} limit.`);
    out.push({
      id: `card-overdue:${o.occurrenceId}`,
      kind: "card-overdue",
      question: "attention",
      severity: "critical",
      headline: `${o.name.replace(/ bill$/, "")} bill is overdue`,
      evidence,
      impact: o.amount,
      date: o.date,
      days: o.days,
      confidence: o.recordsBehind ? 0.6 : 1,
      action: { label: "Mark paid", target: { kind: "inspect", ref: { kind: "commitment", id: o.occurrenceId } }, pay: o.occurrenceId },
      secondary: { label: "Open card", target: { kind: "inspect", ref: { kind: "card", id: cardId } } },
      refs: [{ kind: "card", id: cardId }],
      occurrenceIds: [o.occurrenceId],
      root: `card:${cardId}`,
      allow: NO_DISMISS,
    });
  }
  const rest = overdue.filter((x) => x.kind !== "card");
  if (rest.length) {
    const total = rest.reduce((s, o) => s + o.amount, 0);
    const one = rest.length === 1 ? rest[0] : undefined;
    const allBehind = rest.every((o) => o.recordsBehind);
    out.push({
      id: `overdue:${hash(rest.map((o) => o.occurrenceId))}`,
      kind: "bills-overdue",
      question: "attention",
      severity: allBehind ? "warning" : "critical",
      headline: one ? `${one.name} is overdue` : `${rest.length} bills are overdue, ${w.m(total)} in all`,
      evidence: one
        ? [`${w.m(one.amount)} was due ${w.d(one.date)}, ${w.when(one.date)}.`, payerNote(c, one)]
        : [
            ...rest.slice(0, 4).map((o) => `${o.name}: ${w.m(o.amount)}, due ${w.d(o.date)}${o.recordsBehind ? " (no record on that account since)" : ""}.`),
            ...(rest.length > 4 ? [`And ${w.n(rest.length - 4, "more")}.`] : []),
            ...(allBehind ? ["Your records for these accounts end before the due dates. If you've paid them, mark them paid."] : []),
          ],
      impact: total,
      date: rest[0].date,
      days: rest[0].days,
      confidence: allBehind ? 0.55 : 1,
      action: one
        ? { label: "Mark paid", target: { kind: "inspect", ref: { kind: "commitment", id: one.occurrenceId } }, pay: one.occurrenceId }
        : { label: "Review overdue bills", target: { kind: "explain", topic: "obligations" } },
      refs: rest.map((o) => ({ kind: "commitment" as const, id: o.occurrenceId })),
      occurrenceIds: rest.map((o) => o.occurrenceId),
      root: "bills-overdue",
      allow: NO_DISMISS,
    });
  }
  return out;
}

/** Bills you pay yourself that fall due within your reminder window. */
function dueSoon(c: InsightContext): Draft[] {
  const w = words(c);
  const out: Draft[] = [];
  const policyLinked = (o: Obligation) => o.kind === "insurance" && o.link?.kind === "policy";
  const soon = c.schedule.items.filter((o) => o.status === "due" && o.days >= 0 && o.days <= c.prefs.billReminderDays && !policyLinked(o));
  for (const o of soon.filter((x) => x.kind === "card" && x.link)) {
    const cardId = o.link!.id;
    const stmt = c.ws.getCard(cardId) ? c.ws.cardStatus(cardId, c.txns).statements.find((s) => s.due === o.date) : undefined;
    out.push({
      id: `card-due:${o.occurrenceId}`,
      kind: "card-due",
      question: "attention",
      severity: "warning",
      headline: `${o.name.replace(/ bill$/, "")} bill of ${w.m(o.amount)} due ${w.when(o.date)}`,
      evidence: [
        `Due ${w.d(o.date)}. ${o.certainty === "estimated" ? "No statement yet: the amount is what is on the card now. " : ""}${payerNote(c, o)}`,
        ...(stmt?.minimumRemaining ? [`The minimum due is ${w.m(stmt.minimumRemaining)}; paying in full avoids interest.`] : []),
      ],
      impact: o.amount,
      date: o.date,
      days: o.days,
      confidence: o.certainty === "confirmed" ? 1 : 0.8,
      action: { label: "Mark paid", target: { kind: "inspect", ref: { kind: "commitment", id: o.occurrenceId } }, pay: o.occurrenceId },
      secondary: { label: "Open card", target: { kind: "inspect", ref: { kind: "card", id: cardId } } },
      refs: [{ kind: "card", id: cardId }],
      occurrenceIds: [o.occurrenceId],
      root: `card:${cardId}`,
      allow: NO_DISMISS,
    });
  }
  const rest = soon.filter((x) => x.kind !== "card");
  if (rest.length) {
    const one = rest.length === 1 ? rest[0] : undefined;
    const total = rest.reduce((s, o) => s + o.amount, 0);
    out.push({
      id: `due:${hash(rest.map((o) => o.occurrenceId))}`,
      kind: "bills-due",
      question: "attention",
      severity: "warning",
      headline: one ? `${one.name}: ${w.m(one.amount)} due ${w.when(one.date)}` : `${rest.length} bills to pay in the next ${c.prefs.billReminderDays} days, ${w.m(total)}`,
      evidence: one ? [payerNote(c, one), "Autopay is off, so it waits for you."] : rest.slice(0, 4).map((o) => `${o.name}: ${w.m(o.amount)} on ${w.d(o.date)}.`),
      impact: total,
      date: rest[0].date,
      days: rest[0].days,
      confidence: 1,
      action: one
        ? { label: "Mark paid", target: { kind: "inspect", ref: { kind: "commitment", id: one.occurrenceId } }, pay: one.occurrenceId }
        : { label: "See the bills", target: { kind: "explain", topic: "obligations" } },
      refs: rest.map((o) => ({ kind: "commitment" as const, id: o.occurrenceId })),
      occurrenceIds: rest.map((o) => o.occurrenceId),
      root: "bills-due",
      allow: NO_DISMISS,
    });
  }
  return out;
}

/** Autopay bills past their date with no debit, on accounts whose records are otherwise current: the debit may have failed. */
function autopayMissing(c: InsightContext): Draft[] {
  const w = words(c);
  const items = c.schedule.items.filter((o) => o.status === "unconfirmed" && !o.recordsBehind);
  if (!items.length) return [];
  const one = items.length === 1 ? items[0] : undefined;
  return [
    {
      id: `autopay:${hash(items.map((o) => o.occurrenceId))}`,
      kind: "autopay-missing",
      question: "attention",
      severity: "warning",
      headline: one ? `No debit recorded for ${one.name}` : `No debit recorded for ${items.length} autopay bills`,
      evidence: [
        ...items.slice(0, 4).map((o) => `${o.name}: ${w.m(o.amount)}, due ${w.d(o.date)} from ${c.ws.ledgerAccountShort(o.payFromId)}.`),
        "The account has later transactions, so the debit may have failed. A failed auto-debit can bring a bounce charge.",
      ],
      impact: items.reduce((s, o) => s + o.amount, 0),
      date: items[0].date,
      days: items[0].days,
      confidence: 0.8,
      action: one ? { label: "Open bill", target: { kind: "inspect", ref: { kind: "commitment", id: one.occurrenceId } } } : { label: "Review bills", target: { kind: "explain", topic: "obligations" } },
      refs: items.map((o) => ({ kind: "commitment" as const, id: o.occurrenceId })),
      occurrenceIds: items.map((o) => o.occurrenceId),
      root: "autopay",
      allow: NO_DISMISS,
    },
  ];
}

/** Spendable cash running out within the outlook, overall or in one account. */
function liquidity(c: InsightContext): Draft[] {
  const w = words(c);
  const out: Draft[] = [];
  const p = c.projection;
  if (p.shortfall) {
    const at = p.points.find((x) => x.date === p.shortfall!.date)!;
    const billsBy = p.events.filter((e) => e.amount < 0 && e.date <= p.shortfall!.date).reduce((s, e) => s - e.amount, 0);
    const incomeBy = p.events.filter((e) => e.amount > 0 && e.date <= p.shortfall!.date).reduce((s, e) => s + e.amount, 0);
    const pools = cashPools(c.ws);
    const reserve = pools.reserve.reduce((s, id) => s + c.ws.accountBalance(id, c.txns), 0);
    out.push({
      id: `shortfall:${c.ws.month}`,
      kind: "shortfall",
      question: "outlook",
      severity: at.expected < 0 ? "critical" : "warning",
      headline: `Spendable cash may run short around ${w.d(p.shortfall.date)}`,
      evidence: [
        `${w.m(p.opening)} is spendable today. ${w.m(billsBy)} of bills, EMIs and SIPs leave it by ${w.d(p.shortfall.date)}${incomeBy ? `, and ${w.m(incomeBy)} usually comes in` : ""}.`,
        at.expected < 0
          ? `At your usual spending pace it is ${w.m(-at.expected)} short by then.`
          : `At your busiest recent pace it is ${w.m(p.shortfall.amount)} short; at your usual pace it just holds, at ${w.m(at.expected)}.`,
        ...(reserve > 0 ? [`${w.m(reserve)} held for goals isn't counted.`] : []),
      ],
      impact: p.shortfall.amount,
      date: p.shortfall.date,
      days: diffDays(p.shortfall.date, c.ws.today),
      confidence: p.confidence === "high" ? 0.85 : p.confidence === "medium" ? 0.7 : 0.5,
      action: { label: "See the outlook", target: { kind: "explain", topic: "outlook" } },
      refs: [],
      root: "liquidity",
      allow: NO_DISMISS,
    });
  }
  for (const r of c.risks) {
    const name = c.ws.ledgerAccountShort(r.accountId);
    const donor = c.ws.cashAccounts
      .filter((a) => a.liquid && a.id !== r.accountId && !a.goalId)
      .map((a) => {
        const own = c.schedule.items.filter((o) => o.payFromId === a.id).reduce((s, o) => s + o.amount, 0);
        return { a, spare: c.ws.accountBalance(a.id, c.txns) - own };
      })
      .filter((x) => x.spare > r.shortBy)
      .sort((x, y) => y.spare - x.spare)[0];
    const move = Math.ceil(r.shortBy / 1000) * 1000;
    out.push({
      id: `account-risk:${r.accountId}:${r.date}`,
      kind: "account-shortfall",
      question: "outlook",
      severity: diffDays(r.date, c.ws.today) <= 7 ? "critical" : "warning",
      headline: `${name} may not cover its debits on ${w.d(r.date)}`,
      evidence: [
        `It holds ${w.m(r.balance)} and pays out ${w.m(r.outgoing)} in the next ${c.schedule.days} days: ${w.list(r.bills.slice(0, 3))}${r.bills.length > 3 ? " and more" : ""}.`,
        `Move about ${w.m(move)} in before ${w.d(r.date)}${donor ? `. ${c.ws.ledgerAccountShort(donor.a.id)} has ${w.m(donor.spare)} more than its own bills need` : ""}.`,
      ],
      impact: r.shortBy,
      date: r.date,
      days: diffDays(r.date, c.ws.today),
      confidence: c.fresh.state === "current" ? 0.85 : 0.6,
      action: { label: "Open account", target: { kind: "inspect", ref: { kind: "account", id: r.accountId } } },
      secondary: { label: "See the outlook", target: { kind: "explain", topic: "outlook" } },
      refs: [{ kind: "account", id: r.accountId }],
      root: `account:${r.accountId}`,
      allow: NO_DISMISS,
    });
  }
  return out;
}

/** This month's spending against the same days of recent months, with budgets and merchants folded in by category. */
function spending(c: InsightContext): Draft[] {
  const v = c.month;
  if (!v) return [];
  const w = words(c);
  const out: Draft[] = [];
  const elapsed = parts(v.window.to).d;
  const monthName = formatMonth(monthOf(v.window.to), "MMMM");
  const months = c.monthComparison;
  const span = months.length ? `${formatMonth(months[0], "MMM")}–${formatMonth(months[months.length - 1], "MMM")}` : "";
  const threshold = Math.max(2000, c.income * 0.03);
  const period = { from: v.window.from, to: v.window.to };

  // Budgets, by category.
  const alertAt = c.prefs.budgetAlertAt / 100;
  const daysLeft = (() => {
    const { y, m } = parts(v.window.to);
    return daysInMonth(y, m) - elapsed;
  })();
  const byCategory = new Map<string, Draft>();
  const brief = new Map<string, string>();
  for (const cat of v.categories) {
    if (!cat.budget) continue;
    const over = cat.amount > cat.budget;
    const heading = cat.projected !== null && cat.projected > cat.budget * 1.05 && cat.amount >= cat.budget * 0.5;
    // Close to the limit only matters if the rest of the month is likely to cross it.
    const near = cat.amount >= cat.budget * alertAt && (cat.projected === null || cat.projected > cat.budget);
    if (!over && !heading && !near) continue;
    const left = cat.budget - cat.amount;
    const rises = cat.projected !== null && cat.projected > cat.amount * 1.02;
    const evidence = [
      `${w.m(cat.amount)} of ${w.m(cat.budget)} spent by the ${ordinal(elapsed)}, ${w.n(daysLeft, "day")} left.`,
      over
        ? `${w.m(-left)} over budget${rises ? `; at your usual pace it ends near ${w.m(cat.projected!)}` : ""}.`
        : rises
          ? `At your usual pace it reaches ${w.m(cat.projected!)} by month end. ${w.m(left)} is left: about ${w.m(left / Math.max(1, daysLeft))} a day.`
          : `${w.m(left)} is left: about ${w.m(left / Math.max(1, daysLeft))} a day.`,
    ];
    brief.set(
      cat.id,
      `${cat.name}: ${w.m(cat.amount)} of ${w.m(cat.budget)}${over ? `, ${w.m(-left)} over` : rises ? `, heading to ${w.m(cat.projected!)}` : ""}.`,
    );
    if (cat.baseline !== null && cat.baseline > 0) evidence.push(`By this day you usually spend ${w.m(cat.baseline)} on ${cat.name.toLowerCase()} (${span}).`);
    byCategory.set(cat.id, {
      id: `budget:${cat.id}:${monthOf(v.window.to)}`,
      kind: over ? "budget-over" : "budget-risk",
      question: "movement",
      severity: over || heading ? "warning" : "info",
      headline: over ? `${cat.name} is ${w.m(-left)} over budget` : heading ? `${cat.name} is heading over budget` : `${cat.name} is at ${Math.round((cat.amount / cat.budget) * 100)}% of budget`,
      evidence,
      impact: over ? -left : cat.projected !== null ? Math.max(0, cat.projected - cat.budget) : undefined,
      confidence: c.fresh.state === "current" ? 0.9 : 0.7,
      action: { label: "See where it went", target: { kind: "inspect", ref: { kind: "category", id: cat.id } } },
      secondary: { label: "Transactions", target: { kind: "transactions", filter: { category: cat.id, ...period, period: "custom" } } },
      refs: [{ kind: "category", id: cat.id }],
      txnIds: cat.txnIds,
      root: `category:${cat.id}`,
      allow: ALLOW_ALL,
    });
  }

  // Merchants well above their usual spend.
  for (const mer of v.merchants) {
    const base = mer.baseline ?? 0;
    if (mer.amount - base < Math.max(threshold, 2500) || mer.amount < 2 * base || (base === 0 && mer.amount < Math.max(5000, threshold))) continue;
    const draft: Draft = {
      id: `merchant:${mer.key}:${monthOf(v.window.to)}`,
      kind: "merchant-spike",
      question: "movement",
      severity: "info",
      headline: base > 0 ? `${mer.label}: ${w.m(mer.amount)} this month, ${(mer.amount / base).toFixed(1)}× your usual` : `${w.m(mer.amount)} at ${mer.label}, new this month`,
      evidence: [
        `${w.n(mer.count, "purchase")} by the ${ordinal(elapsed)}${base > 0 ? `, against ${w.m(base)} by this day on average (${span})` : ""}.`,
      ],
      impact: mer.amount - base,
      confidence: 0.8,
      action: { label: "See transactions", target: { kind: "explain", topic: "merchant", key: mer.key } },
      refs: [],
      txnIds: mer.txnIds,
      root: mer.categoryId ? `category:${mer.categoryId}` : `merchant:${mer.key}`,
      allow: ALLOW_ALL,
    };
    const host = mer.categoryId ? byCategory.get(mer.categoryId) : undefined;
    if (host) host.evidence.push(`${mer.label} alone: ${w.m(mer.amount)}${base > 0 ? `, against ${w.m(base)} usually` : ""}.`);
    else out.push(draft);
  }

  // Overall pace. Categories that drive it fold into it.
  if (v.pace !== null && v.baseline !== null && elapsed >= 5 && months.length >= 2) {
    const delta = v.total - v.baseline;
    if (v.pace >= 1.15 && delta >= threshold) {
      const drivers = v.categories.filter((x) => (x.delta ?? 0) > 0).sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0)).slice(0, 2);
      const evidence = [
        `${w.m(v.total)} by the ${ordinal(elapsed)}, against ${w.m(v.baseline)} by this day on average (${span}).`,
        ...(drivers.length ? [`${w.list(drivers.map((x) => `${x.name} (+${w.m(x.delta!)})`))} account for most of the difference.`] : []),
      ];
      if (v.projected) evidence.push(`At your usual pace for the rest of ${monthName}, it ends near ${w.m(v.projected.expected)}; a usual month is ${w.m(v.projected.typicalMonth)}.`);
      let merged = 0;
      for (const d of drivers) {
        const cat = byCategory.get(d.id);
        if (!cat) continue;
        evidence.push(cat.headline + ".");
        byCategory.delete(d.id);
        merged += 1;
      }
      out.push({
        id: `pace:${monthOf(v.window.to)}`,
        kind: "spending-pace",
        question: "movement",
        severity: "warning",
        headline: `Spending is ${Math.round((v.pace - 1) * 100)}% above your usual pace`,
        evidence,
        context: `Compared with the first ${elapsed} days of ${span}.`,
        impact: delta,
        confidence: c.fresh.state === "current" ? 0.9 : 0.7,
        action: { label: "See what's driving it", target: { kind: "explain", topic: "spending" } },
        refs: drivers.map((x) => ({ kind: "category" as const, id: x.id })),
        root: "spending",
        allow: ALLOW_ALL,
        merged: merged || undefined,
      });
    }
  }
  // Several budgets at once are one conversation, not several alarms.
  const budgets = [...byCategory.values()].sort((a, b) => (b.impact ?? 0) - (a.impact ?? 0));
  if (budgets.length >= 3) {
    const overCount = budgets.filter((b) => b.kind === "budget-over").length;
    const total = budgets.reduce((s, b) => s + (b.impact ?? 0), 0);
    out.push({
      id: `budgets:${monthOf(v.window.to)}:${hash(budgets.map((b) => b.id))}`,
      kind: "budgets",
      question: "movement",
      severity: budgets.some((b) => b.severity === "warning") ? "warning" : "info",
      headline:
        overCount === budgets.length
          ? `${w.n(budgets.length, "budget")} are over, by ${w.m(total)} in all`
          : overCount
            ? `${w.n(overCount, "budget")} over and ${budgets.length - overCount} heading over in ${monthName}`
            : `${w.n(budgets.length, "budget")} are heading over in ${monthName}`,
      evidence: [`By the ${ordinal(elapsed)}, with ${w.n(daysLeft, "day")} left:`, ...budgets.map((b) => brief.get(b.refs[0].id) ?? b.headline)],
      context: span ? `Projections use your pace over ${span}.` : undefined,
      impact: total,
      confidence: c.fresh.state === "current" ? 0.9 : 0.7,
      action: { label: "Review budgets", target: { kind: "page", href: "/budget" } },
      secondary: { label: "Where it went", target: { kind: "explain", topic: "spending" } },
      refs: budgets.flatMap((b) => b.refs),
      txnIds: budgets.flatMap((b) => b.txnIds ?? []),
      root: "budgets",
      allow: ALLOW_ALL,
      merged: budgets.length - 1,
    });
    return out;
  }
  return [...out, ...budgets];
}

/** Recent purchases far larger than usual for their category. */
function largePurchases(c: InsightContext): Draft[] {
  const w = words(c);
  const since = addDays(c.fresh.through, -13);
  const thresholds = new Map<string, number>();
  const amounts = new Map<string, number[]>();
  for (const t of c.txns) {
    if (t.type !== "expense" || t.date >= since || t.commitmentId) continue;
    const list = amounts.get(t.categoryId) ?? [];
    list.push(-t.amount);
    amounts.set(t.categoryId, list);
  }
  for (const [cat, list] of amounts) thresholds.set(cat, Math.max(5000, 3 * (median(list) ?? 0)));
  const floor = Math.max(10000, c.income * 0.15);
  return c.txns
    .filter((t) => t.date >= since && t.date <= c.fresh.through && isOneOff(t, thresholds) && -t.amount >= floor)
    .sort((a, b) => a.amount - b.amount)
    .slice(0, 2)
    .map((t) => ({
      id: `large:${t.id}`,
      kind: "large-transaction",
      question: "movement",
      severity: "info",
      headline: `${w.m(-t.amount)} at ${merchantLabel(t.description)}`,
      evidence: [
        `${formatDate(t.date, "d MMM")}, ${c.ws.getCategory(t.categoryId).name}, from ${c.ws.ledgerAccountShort(t.accountId)}.`,
        `Usual ${c.ws.getCategory(t.categoryId).name.toLowerCase()} purchases are ${w.m(median(amounts.get(t.categoryId) ?? []) ?? 0)}.`,
      ],
      impact: -t.amount,
      date: t.date,
      confidence: 0.9,
      action: { label: "Open transaction", target: { kind: "inspect", ref: { kind: "transaction", id: t.id } } },
      refs: [{ kind: "transaction", id: t.id }],
      txnIds: [t.id],
      root: `txn:${t.id}`,
      allow: ALLOW_ALL,
    }));
}

/** The same purchase recorded twice: one account, one merchant, one amount, within a day. */
function duplicates(c: InsightContext): Draft[] {
  const w = words(c);
  const since = addDays(c.fresh.through, -30);
  const recent = c.txns.filter((t) => t.type === "expense" && !t.commitmentId && t.date >= since);
  const seen = new Map<string, Transaction>();
  const out: Draft[] = [];
  for (const t of [...recent].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const key = `${t.accountId}|${t.amount}|${merchantKey(t.description)}`;
    const prev = seen.get(key);
    if (prev && diffDays(t.date, prev.date) <= 1) {
      out.push({
        id: `dup:${prev.id}:${t.id}`,
        kind: "duplicate",
        question: "attention",
        severity: "warning",
        headline: `Possible duplicate: ${merchantLabel(t.description)}, ${w.m(-t.amount)} twice`,
        evidence: [`On ${w.d(prev.date)}${prev.date === t.date ? "" : ` and ${w.d(t.date)}`}, both from ${c.ws.ledgerAccountShort(t.accountId)}.`, "If one is a mistake, delete it or ask the merchant to reverse it."],
        impact: -t.amount,
        date: t.date,
        confidence: 0.6,
        action: { label: "Open the second", target: { kind: "inspect", ref: { kind: "transaction", id: t.id } } },
        secondary: { label: "Open the first", target: { kind: "inspect", ref: { kind: "transaction", id: prev.id } } },
        refs: [
          { kind: "transaction", id: prev.id },
          { kind: "transaction", id: t.id },
        ],
        txnIds: [prev.id, t.id],
        root: `txn:${t.id}`,
        allow: ALLOW_ALL,
      });
    }
    seen.set(key, t);
  }
  return out.slice(0, 3);
}

/** A fixed bill charged more than last time. */
function priceChanges(c: InsightContext): Draft[] {
  const w = words(c);
  const out: Draft[] = [];
  const byCommitment = new Map<string, Transaction[]>();
  for (const t of c.txns) {
    if (!t.commitmentId || t.amount >= 0 || t.type === "card_payment") continue;
    const list = byCommitment.get(t.commitmentId);
    if (list) list.push(t);
    else byCommitment.set(t.commitmentId, [t]);
  }
  for (const [id, list] of byCommitment) {
    const commitment = c.ws.getCommitment(id);
    if (!commitment || commitment.variable || commitment.kind === "card" || list.length < 2) continue;
    const [prev, last] = [...list].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-2);
    const before = -prev.amount;
    const now = -last.amount;
    if (now <= before * 1.02 || now - before < 10 || diffDays(c.ws.today, last.date) > 60) continue;
    const yearly = (now - before) * 12 / ({ Monthly: 1, "Bi-monthly": 2, Quarterly: 3, Yearly: 12 }[commitment.cadence] ?? 1);
    out.push({
      id: `price:${id}:${last.id}`,
      kind: "price-change",
      question: "movement",
      severity: "info",
      headline: `${commitment.name} went up to ${w.m(now)} from ${w.m(before)}`,
      evidence: [`${formatPct(((now - before) / before) * 100, { decimals: 0, sign: true })} on ${w.d(last.date)}: about ${w.m(yearly)} more a year.`],
      impact: yearly,
      date: last.date,
      confidence: 0.9,
      action: { label: "Open the charge", target: { kind: "inspect", ref: { kind: "transaction", id: last.id } } },
      refs: [{ kind: "commitment", id }],
      txnIds: [prev.id, last.id],
      root: `commitment:${id}`,
      allow: ALLOW_ALL,
    });
  }
  return out;
}

/** The same charge every month that isn't set up as a bill. */
function untrackedRecurring(c: InsightContext): Draft[] {
  const months = c.fresh.completeMonths.slice(-3);
  if (months.length < 3) return [];
  const w = words(c);
  const wanted = new Set(months);
  const groups = new Map<string, Transaction[]>();
  for (const t of c.txns) {
    if (t.type !== "expense" || t.commitmentId || !wanted.has(monthOf(t.date))) continue;
    const key = merchantKey(t.description);
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }
  const names = new Set(c.ws.commitments.map((x) => merchantKey(x.name)));
  const out: Draft[] = [];
  for (const [key, list] of groups) {
    if (names.has(key) || list.length !== months.length || new Set(list.map((t) => monthOf(t.date))).size !== months.length) continue;
    const amounts = list.map((t) => -t.amount);
    const mid = median(amounts)!;
    if (amounts.some((a) => Math.abs(a - mid) > mid * 0.1) || mid < 100) continue;
    const last = list.reduce((a, b) => (b.date > a.date ? b : a));
    const day = median(list.map((t) => parts(t.date).d))!;
    out.push({
      id: `recurring:${key}`,
      kind: "untracked-recurring",
      question: "outlook",
      severity: "opportunity",
      headline: `${merchantLabel(last.description)} looks like a monthly charge`,
      evidence: [`${w.m(mid)} around the ${ordinal(Math.round(day))} in each of the last ${months.length} months, and it isn't set up as a bill.`, "As a bill it shows up in your outlook and safe-to-spend before it's charged."],
      impact: mid * 12,
      confidence: 0.75,
      action: {
        label: "Add as a bill",
        target: {
          kind: "add-record",
          collection: "commitments",
          preset: { name: merchantLabel(last.description), kind: "subscription", amount: String(Math.round(-last.amount)), cadence: "Monthly", payFromId: last.accountId, categoryId: last.categoryId },
        },
      },
      secondary: { label: "See charges", target: { kind: "explain", topic: "merchant", key } },
      refs: [],
      txnIds: list.map((t) => t.id),
      root: `merchant:${key}`,
      allow: ALLOW_ALL,
    });
  }
  return out.slice(0, 2);
}

/** Cards using a large share of their limit. */
function utilisation(c: InsightContext): Draft[] {
  const w = words(c);
  return c.ws.cards
    .map((card) => c.ws.cardStatus(card.id, c.txns))
    .filter((s) => s.card.limit > 0 && s.utilization > 0.3)
    .map((s) => ({
      id: `util:${s.card.id}:${c.ws.month}`,
      kind: "card-utilisation",
      question: "attention" as const,
      severity: (s.utilization > 0.5 ? "warning" : "info") as InsightSeverity,
      headline: `${s.card.name} is ${Math.round(s.utilization * 100)}% used`,
      evidence: [
        `${w.m(s.outstanding)} of a ${w.m(s.card.limit)} limit: ${w.m(s.statementDue)} billed, ${w.m(s.unbilled)} not yet billed.`,
        "Lenders generally prefer card balances under 30% of the limit.",
      ],
      impact: s.outstanding - s.card.limit * 0.3,
      confidence: 1,
      action: { label: "Open card", target: { kind: "inspect", ref: { kind: "card", id: s.card.id } } },
      refs: [{ kind: "card", id: s.card.id }],
      root: `card:${s.card.id}`,
      allow: ALLOW_ALL,
    }));
}

/** Goals whose funding falls short of what the date needs, worked out from the records rather than the stored status. */
/** Past this horizon, growth on what is set aside dominates, so straight-line maths would mislead; the goal's own status decides. */
const GOAL_LINEAR_MONTHS = 36;

function goals(c: InsightContext): Draft[] {
  const w = words(c);
  const out: Draft[] = [];
  const behind: { g: (typeof c.ws.goals)[number]; needed: number | null; monthsLeft: number; ratio: number; saved: number; gap: number }[] = [];
  for (const g of c.ws.goals) {
    const { saved, ratio, gap } = c.ws.goalProgress(g.id);
    const monthsLeft = monthsBetween(c.ws.today, g.targetDate);
    if (gap <= 0) {
      out.push({
        id: `goal-reached:${g.id}`,
        kind: "goal-reached",
        question: "progress",
        severity: "positive",
        headline: `${g.name} is fully funded`,
        evidence: [`${w.m(saved)} set aside against a ${w.m(g.target)} target.`],
        confidence: 1,
        action: { label: "Open goal", target: { kind: "inspect", ref: { kind: "goal", id: g.id } } },
        refs: [{ kind: "goal", id: g.id }],
        root: `goal:${g.id}`,
        allow: ALLOW_ALL,
      });
      continue;
    }
    if (monthsLeft <= 0) {
      out.push({
        id: `goal-late:${g.id}`,
        kind: "goal-late",
        question: "progress",
        severity: "warning",
        headline: `${g.name} passed its date ${w.m(gap)} short`,
        evidence: [`${Math.round(ratio * 100)}% funded; the target date was ${formatDate(g.targetDate, "MMM yyyy")}. Move the date or the target.`],
        impact: gap,
        confidence: 1,
        action: { label: "Open goal", target: { kind: "inspect", ref: { kind: "goal", id: g.id } } },
        refs: [{ kind: "goal", id: g.id }],
        root: `goal:${g.id}`,
        allow: ALLOW_ALL,
      });
      continue;
    }
    if (monthsLeft > GOAL_LINEAR_MONTHS) {
      if (g.status === "behind") behind.push({ g, needed: null, monthsLeft, ratio, saved, gap });
      continue;
    }
    const needed = gap / monthsLeft;
    if (needed > g.monthlyPlan * 1.1) behind.push({ g, needed, monthsLeft, ratio, saved, gap });
  }
  if (!behind.length) return out;

  behind.sort((a, b) => a.monthsLeft - b.monthsLeft);
  const line = (b: (typeof behind)[number]) =>
    b.needed !== null
      ? `${b.g.name}: ${w.m(b.needed)} a month needed by ${formatDate(b.g.targetDate, "MMM yyyy")}, ${b.g.monthlyPlan ? `${w.m(b.g.monthlyPlan)} planned` : "nothing planned"}. ${Math.round(b.ratio * 100)}% funded.`
      : `${b.g.name}: marked behind plan, ${Math.round(b.ratio * 100)}% funded with ${w.n(b.monthsLeft, "month")} to go.`;
  const severity = behind.some((b) => b.monthsLeft <= 6) ? "warning" : "info";
  const monthly = behind.reduce((s, b) => s + (b.needed !== null ? Math.max(0, b.needed - b.g.monthlyPlan) : 0), 0);
  const refs = behind.map((b) => ({ kind: "goal" as const, id: b.g.id }));

  if (behind.length === 1) {
    const b = behind[0];
    out.push({
      id: `goal:${b.g.id}:${c.ws.month}`,
      kind: "goal-behind",
      question: "progress",
      severity,
      headline: b.needed !== null ? `${b.g.name} needs ${w.m(b.needed)} a month to stay on time` : `${b.g.name} is behind plan`,
      evidence: [
        `${Math.round(b.ratio * 100)}% funded: ${w.m(b.saved)} of ${w.m(b.g.target)}, with ${w.n(b.monthsLeft, "month")} to ${formatDate(b.g.targetDate, "MMM yyyy")}.`,
        ...(b.needed !== null
          ? [b.g.monthlyPlan ? `The plan sets aside ${w.m(b.g.monthlyPlan)} a month, ${w.m(b.needed - b.g.monthlyPlan)} less than it now needs.` : "No monthly amount is planned for it."]
          : []),
      ],
      context: b.needed !== null ? "Before any growth on what is already set aside." : undefined,
      // Money at stake is what each month falls short, not the whole goal.
      impact: b.needed !== null ? Math.max(0, b.needed - b.g.monthlyPlan) : undefined,
      confidence: b.needed !== null ? 0.9 : 0.7,
      action: { label: "Open goal", target: { kind: "inspect", ref: { kind: "goal", id: b.g.id } } },
      refs,
      root: `goal:${b.g.id}`,
      allow: ALLOW_ALL,
    });
    return out;
  }

  out.push({
    id: `goals:${c.ws.month}:${hash(behind.map((b) => b.g.id))}`,
    kind: "goals-behind",
    question: "progress",
    severity,
    headline: monthly > 0 ? `${w.n(behind.length, "goal")} need ${w.m(monthly)} a month more than planned` : `${w.n(behind.length, "goal")} are behind plan`,
    evidence: behind.map(line),
    context: `Straight-line amounts for goals within ${GOAL_LINEAR_MONTHS / 12} years, before any growth on what is already set aside.`,
    impact: monthly > 0 ? monthly : undefined,
    confidence: 0.85,
    action: { label: "Review goals", target: { kind: "page", href: "/goals" } },
    secondary: { label: `Open ${behind[0].g.name}`, target: { kind: "inspect", ref: refs[0] } },
    refs,
    root: "goals",
    allow: ALLOW_ALL,
    merged: behind.length - 1,
  });
  return out;
}

function renewals(c: InsightContext): Draft[] {
  const w = words(c);
  const out: Draft[] = [];
  for (const p of c.ws.policies) {
    const days = diffDays(p.renewsOn, c.ws.today);
    if (p.premium <= 0 || days < 0 || days > 30) continue;
    const bill = c.schedule.items.find((o) => o.link?.kind === "policy" && o.link.id === p.id);
    const autopay = bill?.autopay ?? c.ws.commitments.find((x) => x.link?.kind === "policy" && x.link.id === p.id)?.autopay ?? false;
    out.push({
      id: `policy:${p.id}:${p.renewsOn}`,
      kind: "policy-renewal",
      question: "attention",
      severity: autopay ? "info" : days <= 7 ? "warning" : "info",
      headline: `${p.name} renews ${w.when(p.renewsOn)}, ${w.m(p.premium)}`,
      evidence: [
        `${p.insurer}, cover ${w.m(p.cover)} for ${p.insured}.`,
        autopay ? "On autopay." : `No autopay${bill ? `: pays from ${c.ws.ledgerAccountShort(bill.payFromId)}` : ""}. Compare quotes before it renews.`,
      ],
      impact: p.premium,
      date: p.renewsOn,
      days,
      confidence: 1,
      action: bill && !autopay ? { label: "Mark paid", target: { kind: "inspect", ref: { kind: "commitment", id: bill.occurrenceId } }, pay: bill.occurrenceId } : { label: "Open policy", target: { kind: "inspect", ref: { kind: "policy", id: p.id } } },
      secondary: bill && !autopay ? { label: "Open policy", target: { kind: "inspect", ref: { kind: "policy", id: p.id } } } : undefined,
      refs: [{ kind: "policy", id: p.id }],
      occurrenceIds: bill ? [bill.occurrenceId] : undefined,
      root: `policy:${p.id}`,
      allow: autopay ? ALLOW_ALL : NO_DISMISS,
    });
  }
  return out;
}

/** Deposits maturing within a month, or past maturity and still on record as open. */
function deposits(c: InsightContext): Draft[] {
  const w = words(c);
  const out: Draft[] = [];
  for (const a of c.ws.cashAccounts) {
    if ((a.kind !== "fd" && a.kind !== "rd") || !a.maturityDate) continue;
    const days = diffDays(a.maturityDate, c.ws.today);
    if (days > 30) continue;
    const goal = a.goalId ? c.ws.getGoal(a.goalId) : undefined;
    const matured = days < 0;
    out.push({
      id: `deposit:${a.id}:${a.maturityDate}`,
      kind: matured ? "deposit-matured" : "deposit-maturing",
      question: matured ? "position" : "outlook",
      severity: matured ? "warning" : "opportunity",
      headline: matured ? `${a.name} matured ${w.when(a.maturityDate)}` : `${a.name} matures ${w.when(a.maturityDate)}`,
      evidence: [
        matured
          ? `It is still on record as open, at ${w.m(c.ws.accountBalance(a.id, c.txns))}. Record where the ${w.m(a.maturityAmount ?? 0)} went, or that it renewed.`
          : `${w.m(a.maturityAmount ?? c.ws.accountBalance(a.id, c.txns))} at maturity${a.interestRate ? `, earning ${a.interestRate}% a year until then` : ""}. Decide whether to renew it or move it.`,
        ...(goal ? [`It is part of ${goal.name}.`] : []),
      ],
      impact: a.maturityAmount,
      date: a.maturityDate,
      days,
      confidence: 1,
      action: { label: "Open deposit", target: { kind: "inspect", ref: { kind: "account", id: a.id } } },
      refs: [{ kind: "account", id: a.id }],
      root: `account:${a.id}`,
      allow: ALLOW_ALL,
    });
  }
  return out;
}

/** Spendable cash well beyond what the next 30 days need, sitting at a low rate. */
function idleCash(c: InsightContext): Draft[] {
  const w = words(c);
  const pools = cashPools(c.ws);
  const need = c.schedule.cashOut + c.projection.rate.expected * 30;
  const excess = c.schedule.spendable - need;
  const floor = Math.max(100000, c.income * 0.5);
  // Needs a real picture of what the coming weeks cost: complete months of spending and bills on record.
  if (c.projection.rate.basis !== "history" || !c.ws.commitments.length) return [];
  if (excess < floor || c.projection.shortfall || c.risks.length) return [];
  const low = pools.spendable
    .map((id) => c.ws.getAccount(id)!)
    .filter((a) => a.kind !== "cash" && (a.interestRate ?? 0) <= 4)
    .map((a) => ({ a, balance: c.ws.accountBalance(a.id, c.txns) }))
    .sort((x, y) => y.balance - x.balance);
  if (!low.length || low[0].balance < floor) return [];
  const better = c.ws.cashAccounts.filter((a) => a.liquid && (a.interestRate ?? 0) > 4).sort((x, y) => (y.interestRate ?? 0) - (x.interestRate ?? 0))[0];
  const emergency = c.ws.goals.find((g) => g.kind === "emergency");
  const emergencyGap = emergency ? c.ws.goalProgress(emergency.id).gap : 0;
  const evidence = [
    `${w.m(c.schedule.spendable)} is spendable; the next 30 days need about ${w.m(need)} for bills and usual spending.`,
    `${c.ws.ledgerAccountShort(low[0].a.id)} holds ${w.m(low[0].balance)} at ${low[0].a.interestRate ?? 0}% a year.`,
  ];
  if (better) {
    const extra = (Math.min(excess, low[0].balance) * ((better.interestRate ?? 0) - (low[0].a.interestRate ?? 0))) / 100;
    evidence.push(`At ${better.interestRate}% (${c.ws.ledgerAccountShort(better.id)}), ${w.m(Math.min(excess, low[0].balance))} would earn about ${w.m(extra)} more a year.`);
  }
  if (emergency && emergencyGap > 0) evidence.push(`${emergency.name} is ${w.m(emergencyGap)} short of its ${w.m(emergency.target)} target.`);
  return [
    {
      id: `idle:${c.ws.month}`,
      kind: "idle-cash",
      question: "position",
      severity: "opportunity",
      headline: `${w.m(excess)} more than the next 30 days need is in low-interest savings`,
      evidence,
      impact: excess,
      confidence: c.fresh.state === "current" ? 0.75 : 0.5,
      action: { label: "See your cash", target: { kind: "explain", topic: "liquid" } },
      secondary: emergency && emergencyGap > 0 ? { label: "Open emergency fund", target: { kind: "inspect", ref: { kind: "goal", id: emergency.id } } } : undefined,
      refs: [{ kind: "account", id: low[0].a.id }],
      root: "idle-cash",
      allow: ALLOW_ALL,
    },
  ];
}

/** One holding carrying too much of the market-linked portfolio. */
function concentration(c: InsightContext): Draft[] {
  const w = words(c);
  const market = c.ws.holdings.filter((h) => h.assetClass !== "retirement");
  const total = market.reduce((s, h) => s + h.current, 0);
  if (total < 500000) return [];
  const out: Draft[] = [];
  for (const h of market) {
    const share = h.current / total;
    const stock = h.assetClass === "equity" && !/etf|fund|bees/i.test(`${h.type} ${h.name}`);
    if (share < (stock ? 0.15 : 0.3)) continue;
    out.push({
      id: `concentration:${h.id}:${c.ws.month}`,
      kind: "concentration",
      question: "position",
      severity: "info",
      headline: `${h.name} is ${Math.round(share * 100)}% of your investments`,
      evidence: [`${w.m(h.current)} of ${w.m(total)} in market-linked holdings.`, stock ? "A single company's shares carry risks a fund spreads out." : "One holding carries most of the portfolio's risk."],
      impact: h.current,
      confidence: 1,
      action: { label: "Open holding", target: { kind: "inspect", ref: { kind: "holding", id: h.id } } },
      refs: [{ kind: "holding", id: h.id }],
      root: `holding:${h.id}`,
      allow: ALLOW_ALL,
    });
  }
  return out;
}

/** The savings rate of the last three complete months against the three before. */
function savingsTrend(c: InsightContext): Draft[] {
  const months = c.fresh.completeMonths.slice(-6);
  if (months.length < 4) return [];
  const rates = months.map((m) => ({ m, f: flowsIn(c.txns, monthWindow(m), c.interestOf) }));
  const recent = rates.slice(-3);
  const earlier = rates.slice(0, -3);
  const rate = (list: typeof rates) => {
    const income = list.reduce((s, x) => s + x.f.income, 0);
    return income > 0 ? list.reduce((s, x) => s + x.f.saved, 0) / income : null;
  };
  const now = rate(recent);
  const before = rate(earlier);
  if (now === null || before === null || before - now < 0.08) return [];
  const w = words(c);
  return [
    {
      id: `savings-rate:${months[months.length - 1]}`,
      kind: "savings-decline",
      question: "progress",
      severity: "warning",
      headline: `Savings rate fell to ${Math.round(now * 100)}% from ${Math.round(before * 100)}%`,
      evidence: [
        `${formatMonth(recent[0].m, "MMM")}–${formatMonth(recent[recent.length - 1].m, "MMM")} against ${formatMonth(earlier[0].m, "MMM")}–${formatMonth(earlier[earlier.length - 1].m, "MMM")}.`,
        ...recent.map((x) => `${formatMonth(x.m, "MMMM")}: ${x.f.savingsRate === null ? "no income" : `${Math.round(x.f.savingsRate * 100)}%`}, spending ${w.m(x.f.spending)}.`),
      ],
      confidence: 0.9,
      action: { label: "See savings rate", target: { kind: "explain", topic: "savings-rate" } },
      refs: [],
      root: "savings-rate",
      allow: ALLOW_ALL,
    },
  ];
}

/* ───────────── Priority, merging and state ───────────── */

const SEVERITY_WEIGHT: Record<InsightSeverity, number> = { critical: 1, warning: 0.7, info: 0.4, opportunity: 0.35, positive: 0.15 };

function urgency(days: number | undefined): number {
  if (days === undefined) return 0.35;
  if (days < 0) return 1;
  if (days <= 3) return 0.9;
  if (days <= 7) return 0.75;
  if (days <= 14) return 0.55;
  if (days <= 30) return 0.4;
  return 0.25;
}

/** Severity, then how soon, then how much money, weighed by confidence. */
export function scoreInsight(i: Draft, income: number): number {
  const scale = Math.max(income, 50000);
  const impact = i.impact ? Math.min(1, Math.log10(1 + (10 * Math.abs(i.impact)) / scale)) : 0.2;
  // Progress towards a goal moves slowly: without a date it is less pressing than this month's money.
  const soon = i.days === undefined && i.question === "progress" ? 0.2 : urgency(i.days);
  return Math.round(100 * (0.45 * SEVERITY_WEIGHT[i.severity] + 0.3 * soon + 0.25 * impact) * (0.5 + 0.5 * i.confidence));
}

const SEVERITY_ORDER: InsightSeverity[] = ["critical", "warning", "info", "opportunity", "positive"];

/** Insights with one root become one: the strongest leads, the others become its evidence. */
function merge(list: Insight[]): Insight[] {
  const byRoot = new Map<string, Insight[]>();
  for (const i of list) {
    const group = byRoot.get(i.root);
    if (group) group.push(i);
    else byRoot.set(i.root, [i]);
  }
  const out: Insight[] = [];
  for (const group of byRoot.values()) {
    group.sort((a, b) => b.score - a.score);
    const [lead, ...rest] = group;
    if (!rest.length) {
      out.push(lead);
      continue;
    }
    const severity = SEVERITY_ORDER.find((s) => group.some((g) => g.severity === s))!;
    out.push({
      ...lead,
      severity,
      evidence: [...lead.evidence, ...rest.map((r) => `${r.headline}.`)],
      impact: Math.max(...group.map((g) => g.impact ?? 0)) || lead.impact,
      refs: [...lead.refs, ...rest.flatMap((r) => r.refs)].filter((r, i, all) => all.findIndex((x) => x.kind === r.kind && x.id === r.id) === i),
      occurrenceIds: [...new Set(group.flatMap((g) => g.occurrenceIds ?? []))],
      allow: { dismiss: group.every((g) => g.allow.dismiss), snooze: lead.allow.snooze, acknowledge: lead.allow.acknowledge },
      merged: (lead.merged ?? 0) + rest.length + rest.reduce((s, r) => s + (r.merged ?? 0), 0),
    });
  }
  return out;
}

/** Every insight the records support, merged by cause, most important first. */
export function generateInsights(c: InsightContext): Insight[] {
  const drafts: Draft[] = [
    ...dataHealth(c),
    ...overdueBills(c),
    ...dueSoon(c),
    ...autopayMissing(c),
    ...liquidity(c),
    ...spending(c),
    ...largePurchases(c),
    ...duplicates(c),
    ...priceChanges(c),
    ...untrackedRecurring(c),
    ...utilisation(c),
    ...goals(c),
    ...renewals(c),
    ...deposits(c),
    ...idleCash(c),
    ...concentration(c),
    ...savingsTrend(c),
  ];
  const scored = drafts.map((d) => ({ ...d, score: scoreInsight(d, c.income) }));
  return merge(scored).sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || b.score - a.score);
}

/* ───────────── What the user did with an insight ───────────── */

export type InsightStateKind = "dismissed" | "acknowledged" | "snoozed";

export interface InsightState {
  state: InsightStateKind;
  /** When it was set. */
  at: ISODate;
  /** Snoozed until this day. */
  until?: ISODate;
}

export type InsightStates = Record<string, InsightState>;

export interface InsightList {
  active: Insight[];
  acknowledged: Insight[];
  /** Dismissed or snoozed for now. */
  hidden: number;
}

/**
 * Applies what the user chose: dismissed ones go until the facts change (a
 * new id), snoozed ones until their day, acknowledged ones move below the
 * rest. An insight that can't be dismissed counts as acknowledged instead.
 */
export function applyInsightStates(insights: Insight[], states: InsightStates, today: ISODate): InsightList {
  const active: Insight[] = [];
  const acknowledged: Insight[] = [];
  let hidden = 0;
  for (const i of insights) {
    const s = states[i.id];
    if (!s) active.push(i);
    else if (s.state === "snoozed" && s.until && s.until > today) hidden += 1;
    else if (s.state === "dismissed" && i.allow.dismiss) hidden += 1;
    else if (s.state === "acknowledged" || s.state === "dismissed") acknowledged.push(i);
    else active.push(i);
  }
  return { active, acknowledged, hidden };
}

/** The snooze lengths offered, in days. */
export const SNOOZE_DAYS = [1, 7, 30] as const;

/** States older than 90 days, or snoozes that have ended, can be dropped. */
export function pruneInsightStates(states: InsightStates, today: ISODate): InsightStates {
  const out: InsightStates = {};
  for (const [id, s] of Object.entries(states)) {
    if (diffDays(today, s.at) > 90) continue;
    if (s.state === "snoozed" && s.until && s.until <= today) continue;
    out[id] = s;
  }
  return out;
}

export type { EntityRef };
