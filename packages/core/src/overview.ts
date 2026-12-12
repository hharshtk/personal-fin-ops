/**
 * The overview: one read of a workspace that answers five questions (CONSTITUTION.md, Article 2).
 *
 *   Position  where do I stand today?            net worth, cash, safe to spend
 *   Movement  what changed?                      flows for a period, spending drivers, net worth drivers
 *   Attention what needs me now?                 prioritised, merged insights
 *   Outlook   what is likely next?               bills, usual income, a cash projection
 *   Progress  am I moving towards my goals?      savings rate, goals that fall behind
 *
 * `buildOverview` is a query: records in, a JSON-serializable answer out, the
 * same on the web, on the phone and on the server. Balances are as of today;
 * flows are for a period. A period with no records has no figures, never
 * zeros. The briefing is assembled from these figures; nothing in it is
 * guessed.
 */
import { addDays, addMonths, diffDays, formatBrief, formatDate, formatMonth, fyLabel, ordinal, parts, type NumberSystem } from "./format";
import { averageFlows, flowKind, flowsIn, interestResolver, merchantKey, monthWindow, sameElapsedWindows, type DayWindow, type Flows } from "./flows";
import { freshness, type Freshness } from "./freshness";
import { applyInsightStates, generateInsights, type DrillTarget, type ExplainTopic, type Insight, type InsightList, type InsightStates } from "./insights";
import { accountRisks, cashPools, cashProjection, obligationSchedule, safeToSpend, type AccountRisk, type ObligationSchedule, type Projection, type SafeToSpend } from "./outlook";
import { isOneOff, spendingView, type SpendingView } from "./spending";
import { amountFor } from "./transactions";
import type { ISODate, MonthKey, Transaction } from "./types";
import { netWorthMovement, previousMonth, type NetWorthMovement } from "./wealth";
import type { Workspace } from "./workspace";

/* ───────────── Periods ───────────── */

export type OverviewPeriodId = "month" | "last-month" | "90d" | "fy";

export const OVERVIEW_PERIODS: readonly { id: OverviewPeriodId; label: string }[] = [
  { id: "month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "90d", label: "90 days" },
  { id: "fy", label: "FY to date" },
];

export const isOverviewPeriod = (v: unknown): v is OverviewPeriodId => OVERVIEW_PERIODS.some((p) => p.id === v);

export interface OverviewPeriod {
  id: OverviewPeriodId;
  /** "December so far", "November to 22 Nov", "90 days to 22 Nov". */
  label: string;
  /** The days with records: from the start of the period to the last day it has records for. */
  window: DayWindow;
  /** The period as asked for. */
  nominal: DayWindow;
  hasData: boolean;
  /** Records stop before the period ends. */
  partial: boolean;
  monthKey?: MonthKey;
  monthInProgress: boolean;
  /** Spans of the same length to compare with, and how to say so. */
  comparison: { label: string; windows: DayWindow[]; months: MonthKey[] } | null;
  /** This month has no records yet, so the default moved to last month. */
  fellBack: boolean;
  /** The ledger starts after the period does, so it is counted from this day. */
  startsLate?: ISODate;
}

const shortDate = (iso: ISODate) => formatDate(iso, "d MMM").replace(/^0/, "");
const span = (months: MonthKey[]) =>
  months.length === 1 ? formatMonth(months[0], "MMMM") : `${formatMonth(months[0], "MMM")}–${formatMonth(months[months.length - 1], "MMM")}`;

export function resolvePeriod(requested: OverviewPeriodId | undefined, ws: Workspace, fresh: Freshness, fyStartMonth = 4): OverviewPeriod {
  const today = ws.today;
  const monthStart = `${ws.month}-01`;
  let id: OverviewPeriodId = requested ?? "month";
  const fellBack = !requested && Boolean(fresh.lastActivity) && fresh.through < monthStart;
  if (fellBack) id = "last-month";

  let nominal: DayWindow;
  let monthKey: MonthKey | undefined;
  switch (id) {
    case "last-month":
      monthKey = previousMonth(ws.month);
      nominal = monthWindow(monthKey);
      break;
    case "90d":
      nominal = { from: addDays(fresh.through, -89), to: fresh.through };
      break;
    case "fy": {
      const { y, m } = parts(today);
      nominal = { from: `${m >= fyStartMonth ? y : y - 1}-${String(fyStartMonth).padStart(2, "0")}-01`, to: today };
      break;
    }
    default:
      monthKey = ws.month;
      nominal = { from: monthStart, to: today };
  }
  const through = nominal.to < fresh.through ? nominal.to : fresh.through;
  // Records can't start before the ledger does: a period reaching further back is counted from its first day.
  const from = nominal.from < ws.ledgerStart ? ws.ledgerStart : nominal.from;
  const hasData = Boolean(fresh.lastActivity) && through >= from;
  const partial = hasData && through < nominal.to;
  const window = { from, to: hasData ? through : nominal.to };
  const monthInProgress = Boolean(monthKey) && (monthKey === ws.month || partial);

  let comparison: OverviewPeriod["comparison"] = null;
  if (hasData && monthKey) {
    const months = fresh.completeMonths.filter((m) => m < monthKey!).slice(-3);
    if (months.length) {
      const elapsed = parts(through).d;
      const full = !monthInProgress;
      comparison = {
        label: full ? `average of ${span(months)}` : `first ${elapsed} days of ${span(months)}`,
        windows: full ? months.map(monthWindow) : sameElapsedWindows(elapsed, months),
        months,
      };
    }
  } else if (hasData && id === "90d") {
    const prev = { from: addDays(window.from, -90), to: addDays(window.from, -1) };
    if (prev.from >= ws.ledgerStart) comparison = { label: "the 90 days before", windows: [prev], months: [] };
  } else if (hasData && id === "fy") {
    const prev = { from: addMonths(window.from, -12), to: addMonths(window.to, -12) };
    if (prev.from >= ws.ledgerStart) comparison = { label: `the same days of ${fyLabel(prev.from, fyStartMonth)}`, windows: [prev], months: [] };
  }

  const monthName = monthKey ? formatMonth(monthKey, "MMMM") : "";
  const label =
    id === "90d"
      ? `90 days to ${shortDate(window.to)}`
      : id === "fy"
        ? `${fyLabel(today, fyStartMonth)} ${partial || through < today ? `to ${shortDate(window.to)}` : "so far"}`
        : !hasData
          ? monthName
          : partial
            ? `${monthName} to ${shortDate(through)}`
            : monthKey === ws.month
              ? `${monthName} so far`
              : monthName;

  return { id, label, window, nominal, hasData, partial, monthKey, monthInProgress, comparison, fellBack, startsLate: from > nominal.from ? from : undefined };
}

/* ───────────── Figures ───────────── */

export type KpiId = "net-worth" | "liquid" | "safe-to-spend" | "income" | "spending" | "cash-flow" | "savings-rate";

export interface Kpi {
  id: KpiId;
  label: string;
  /** "now": a balance as of today. "period": a flow over the chosen period. */
  group: "now" | "period";
  value: number | null;
  unit: "money" | "percent";
  /** Why there is no value. */
  missing?: string;
  /** One line under the figure. */
  note?: string;
  /** Against a comparable earlier figure. `tone` says whether the move is good for you. */
  change?: { amount: number; pct: number | null; label: string; tone: "good" | "bad" | "neutral"; unit: "money" | "points" };
  spark?: { values: number[]; label: string };
  explain: ExplainTopic;
}

/* ───────────── Briefing ───────────── */

export type BriefPart = string | { text: string; tone?: "gain" | "loss" | "due" | "strong"; target?: DrillTarget };

export interface Briefing {
  sentences: BriefPart[][];
  /** Nothing significant to report. */
  calm: boolean;
}

/* ───────────── Supporting figures ───────────── */

export interface DebtSummary {
  total: number;
  loans: number;
  cards: number;
  emiPerMonth: number;
  /** EMIs as a share of usual monthly income. */
  serviceRatio: number | null;
  /** Interest due on the loan schedules over the next 12 months. */
  interestNext12: number;
  nextClosing?: { loanId: string; date: ISODate };
  /** Card balances against card limits, all cards together. */
  utilisation: number | null;
  creditAvailable: number;
}

export interface NotableTxn {
  id: string;
  reason: "income" | "large" | "refund" | "pending" | "new-merchant";
}

export interface SetupStep {
  id: "account" | "transactions" | "income" | "bills" | "budget" | "emergency";
  label: string;
  why: string;
  done: boolean;
  action: DrillTarget;
}

export interface OverviewProfile {
  stage: "empty" | "new" | "established";
  debt: "none" | "some" | "heavy";
  invests: boolean;
  overspending: boolean;
  liquidityRisk: boolean;
  heavyObligations: boolean;
  stale: boolean;
}

export interface MonthSummary {
  month: MonthKey;
  income: number;
  spending: number;
  emi: number;
  invested: number;
  saved: number;
  savingsRate: number | null;
  netCashFlow: number;
}

export interface Overview {
  today: ISODate;
  freshness: Freshness;
  period: OverviewPeriod;
  briefing: Briefing;
  kpis: Kpi[];
  insights: InsightList & { all: Insight[] };
  schedule: ObligationSchedule;
  projection: Projection;
  safe: SafeToSpend;
  risks: AccountRisk[];
  /** Spending in the chosen period. */
  spending: SpendingView | null;
  flows: { current: Flows | null; baseline: Flows | null };
  movement: NetWorthMovement;
  debt: DebtSummary;
  pools: { liquid: number; spendable: number; reserve: number; deposits: number; creditAvailable: number; spendableIds: string[]; reserveIds: string[] };
  /** Complete months, oldest first: up to twelve. */
  months: MonthSummary[];
  notable: NotableTxn[];
  setup: SetupStep[];
  profile: OverviewProfile;
  /** Usual monthly income, from the last three months with any. */
  income: number;
}

export interface OverviewOptions {
  txns: Transaction[];
  paid: ReadonlySet<string>;
  period?: OverviewPeriodId;
  prefs: { numberSystem: NumberSystem; fyStartMonth: number; billReminderDays: number; budgetAlertAt: number };
  insightStates?: InsightStates;
}

/* ───────────── Assembly ───────────── */

export function buildOverview(ws: Workspace, opts: OverviewOptions): Overview {
  const { txns, paid, prefs } = opts;
  const all = txns;
  const fresh = freshness(ws, txns);
  const interestOf = interestResolver(ws.loans, ws.loanSchedule);
  const period = resolvePeriod(opts.period, ws, fresh, prefs.fyStartMonth);
  const income = ws.monthlyTakeHome(all);

  const schedule = obligationSchedule(ws, txns, paid, fresh, 30);
  const projection = cashProjection(ws, txns, schedule, fresh, 30);
  const safe = safeToSpend(ws, schedule, projection);
  const risks = accountRisks(ws, txns, schedule);
  const movement = netWorthMovement(ws, txns, fresh, interestOf);

  // Insights read this month, whatever period is on screen.
  const monthStart = `${ws.month}-01`;
  const monthComparison = fresh.completeMonths.slice(-3);
  const thisMonth =
    fresh.through >= monthStart && monthComparison.length
      ? spendingView(ws, txns, { from: monthStart, to: fresh.through }, sameElapsedWindows(parts(fresh.through).d, monthComparison), {
          monthInProgress: true,
          curveMonth: ws.month,
          comparisonMonths: monthComparison,
        })
      : null;

  const spending = period.hasData
    ? period.id === "month" && thisMonth
      ? thisMonth
      : spendingView(ws, txns, period.window, period.comparison?.windows ?? [], {
          monthInProgress: period.monthInProgress,
          curveMonth: period.monthKey,
          comparisonMonths: period.comparison?.months ?? [],
        })
    : null;

  const all12 = fresh.completeMonths.slice(-12);
  const months: MonthSummary[] = all12.map((m) => {
    const f = flowsIn(txns, monthWindow(m), interestOf);
    return { month: m, income: f.income, spending: f.spending, emi: f.emi, invested: f.invested, saved: f.saved, savingsRate: f.savingsRate, netCashFlow: f.netCashFlow };
  });

  const current = period.hasData ? flowsIn(txns, period.window, interestOf) : null;
  const baseline = period.comparison ? averageFlows(period.comparison.windows.map((w) => flowsIn(txns, w, interestOf))) : null;

  const insights = generateInsights({
    ws,
    txns,
    fresh,
    schedule,
    projection,
    safe,
    risks,
    month: thisMonth,
    monthComparison,
    movement,
    income,
    interestOf,
    prefs,
  });
  const states = applyInsightStates(insights, opts.insightStates ?? {}, ws.today);

  const pools = cashPools(ws);
  const nw = ws.netWorthNow(all);
  const reserve = pools.reserve.reduce((s, id) => s + ws.accountBalance(id, all), 0);
  const debt = debtSummary(ws, all, income);

  const kpis = buildKpis(ws, {
    txns,
    fresh,
    period,
    current,
    baseline,
    months,
    movement,
    safe,
    pools: { ...pools, reserve, liquid: nw.liquid, creditAvailable: debt.creditAvailable },
    owned: nw.assets,
    owed: nw.liabilities,
    system: prefs.numberSystem,
  });

  const profile: OverviewProfile = {
    stage: ws.isEmpty ? "empty" : fresh.completeMonths.length < 1 ? "new" : "established",
    debt: debt.total <= 0 ? "none" : (debt.serviceRatio ?? 0) >= 0.4 || (debt.utilisation ?? 0) >= 0.5 ? "heavy" : "some",
    invests: nw.investments + nw.retirement >= Math.max(1000000, nw.assets * 0.25),
    overspending: insights.some((i) => i.kind === "spending-pace" || i.kind === "budget-over"),
    liquidityRisk: Boolean(projection.shortfall) || risks.length > 0,
    heavyObligations: schedule.spendable > 0 && schedule.cashOut > schedule.spendable * 0.5,
    stale: fresh.state === "stale" || fresh.state === "lagging",
  };

  return {
    today: ws.today,
    freshness: fresh,
    period,
    briefing: buildBriefing(ws, { fresh, period, movement, spending, schedule, projection, risks, active: states.active, system: prefs.numberSystem, nw: nw.netWorth }),
    kpis,
    insights: { ...states, all: insights },
    schedule,
    projection,
    safe,
    risks,
    spending,
    flows: { current, baseline },
    movement,
    debt,
    pools: { liquid: nw.liquid, spendable: schedule.spendable, reserve, deposits: nw.deposits, creditAvailable: debt.creditAvailable, spendableIds: pools.spendable, reserveIds: pools.reserve },
    months,
    notable: notableTransactions(ws, txns, fresh),
    setup: setupSteps(ws, txns, fresh),
    profile,
    income,
  };
}

/* ───────────── Composition ───────────── */

export type OverviewSectionId = "setup" | "outlook" | "spending" | "wealth" | "debt" | "goals" | "activity";

/**
 * The panels under the briefing, figures and findings, in rows, for this
 * person's situation: cash and bills come first when money is tight or
 * obligations are heavy, spending when it is running hot, debt when it weighs
 * on income, a setup list for a new workspace. The findings are not among
 * them: they sit beside the briefing for everyone. The web lays a row side
 * by side, two to a row; a phone reads the rows in order.
 */
export function overviewLayout(ov: Overview, ws: Workspace): OverviewSectionId[][] {
  const p = ov.profile;
  if (p.stage === "empty") return [["setup"]];
  const rows: OverviewSectionId[][] = [];
  if (p.stage === "new") rows.push(["setup"]);
  const cashFirst = p.liquidityRisk || p.heavyObligations || !p.overspending;
  rows.push(cashFirst ? ["outlook", "spending"] : ["spending", "outlook"]);
  const goals: OverviewSectionId[] = ws.goals.length ? ["goals"] : [];
  const rest: OverviewSectionId[] =
    p.debt === "heavy" ? ["debt", "wealth", ...goals, "activity"] : ["wealth", ...(p.debt === "some" ? (["debt"] as const) : []), ...goals, "activity"];
  for (let k = 0; k < rest.length; k += 2) rows.push(rest.slice(k, k + 2));
  return rows;
}

/* ───────────── KPIs ───────────── */

function liquidSeries(ws: Workspace, txns: Transaction[], ids: string[], end: ISODate, days: number): { date: ISODate; value: number }[] {
  const set = new Set(ids);
  const now = ids.reduce((s, id) => s + ws.accountBalance(id, txns), 0);
  const after = new Map<ISODate, number>();
  for (const t of txns) {
    let delta = 0;
    for (const id of set) delta += amountFor(t, id);
    if (delta) after.set(t.date, (after.get(t.date) ?? 0) + delta);
  }
  // Walk back from today: the balance at the end of a day is today's less everything after it.
  const start = addDays(end, -(days - 1)) < ws.ledgerStart ? ws.ledgerStart : addDays(end, -(days - 1));
  let later = 0;
  for (const [date, d] of after) if (date > end) later += d;
  const out: { date: ISODate; value: number }[] = [];
  let value = now - later;
  for (let d = end; d >= start; d = addDays(d, -1)) {
    out.push({ date: d, value });
    value -= after.get(d) ?? 0;
  }
  return out.reverse();
}

function buildKpis(
  ws: Workspace,
  c: {
    txns: Transaction[];
    fresh: Freshness;
    period: OverviewPeriod;
    current: Flows | null;
    baseline: Flows | null;
    months: MonthSummary[];
    movement: NetWorthMovement;
    safe: SafeToSpend;
    pools: { spendable: string[]; reserve: number; liquid: number; creditAvailable: number };
    owned: number;
    owed: number;
    system: NumberSystem;
  },
): Kpi[] {
  const m = (v: number) => formatBrief(v, c.system);
  const { period, current, baseline } = c;
  const cmpLabel = period.comparison ? `vs ${period.comparison.label}` : "";
  const missing = !period.hasData
    ? c.fresh.lastActivity
      ? `No records for ${period.label} yet. The last is from ${shortDate(c.fresh.lastActivity)}.`
      : "No transactions recorded yet."
    : undefined;
  const recent = c.months.slice(-6);
  const flowChange = (now: number, then: number | undefined, more: "good" | "bad"): Kpi["change"] =>
    then === undefined
      ? undefined
      : {
          amount: now - then,
          // A percentage across a change of sign, or from almost nothing, says nothing useful.
          pct: then > 0 && now >= 0 && Math.abs(then) >= 1000 ? ((now - then) / then) * 100 : null,
          label: cmpLabel,
          tone: Math.abs(now - then) < 1 ? "neutral" : (now > then) === (more === "good") ? "good" : "bad",
          unit: "money",
        };

  const mv = c.movement;
  const liquidIds = ws.cashAccounts.filter((a) => a.liquid).map((a) => a.id);
  const series = liquidIds.length && c.fresh.lastActivity ? liquidSeries(ws, c.txns, liquidIds, c.fresh.through, 60) : [];
  const monthAgo = series.length > 30 ? series[series.length - 31] : undefined;
  const lastRate = (() => {
    const income = c.months.slice(-3).reduce((s, x) => s + x.income, 0);
    return income > 0 ? c.months.slice(-3).reduce((s, x) => s + x.saved, 0) / income : null;
  })();

  return [
    {
      id: "net-worth",
      label: "Net worth",
      group: "now",
      value: ws.isEmpty ? null : mv.to.netWorth,
      unit: "money",
      missing: ws.isEmpty ? "Add accounts, investments or loans to see it." : undefined,
      note: ws.isEmpty
        ? undefined
        : `${m(c.owned)} owned, ${m(c.owed)} owed${mv.from ? "" : ". No earlier month-end on record"}`,
      change: mv.change !== null ? { amount: mv.change, pct: mv.pct, label: `since ${shortDate(mv.from!.date)}`, tone: mv.change > 0 ? "good" : mv.change < 0 ? "bad" : "neutral", unit: "money" } : undefined,
      spark: mv.trend.length > 1 ? { values: mv.trend.slice(-13).map((t) => t.netWorth), label: "Month-end net worth, then today" } : undefined,
      explain: "net-worth",
    },
    {
      id: "liquid",
      label: "Liquid cash",
      group: "now",
      value: liquidIds.length ? c.pools.liquid : null,
      unit: "money",
      missing: liquidIds.length ? undefined : "No savings or current account yet.",
      note: [c.pools.reserve > 0 ? `${m(c.pools.reserve)} held for goals` : "", c.pools.creditAvailable > 0 ? `${m(c.pools.creditAvailable)} card credit not counted` : ""].filter(Boolean).join(" · ") || undefined,
      change: monthAgo ? { amount: c.pools.liquid - monthAgo.value, pct: monthAgo.value ? ((c.pools.liquid - monthAgo.value) / Math.abs(monthAgo.value)) * 100 : null, label: `since ${shortDate(monthAgo.date)}`, tone: "neutral", unit: "money" } : undefined,
      spark: series.length > 7 ? { values: series.map((p) => p.value), label: `Liquid cash, last ${series.length} days of records` } : undefined,
      explain: "liquid",
    },
    {
      id: "safe-to-spend",
      label: "Safe to spend",
      group: "now",
      value: c.pools.spendable.length ? c.safe.amount : null,
      unit: "money",
      missing: c.pools.spendable.length ? undefined : "Needs an account you spend from.",
      note: c.pools.spendable.length
        ? !ws.commitments.length
          ? "No bills or EMIs recorded, so nothing is held back yet"
          : c.safe.amount > 0
          ? `${m(c.safe.perDay ?? 0)} a day to ${shortDate(c.safe.through)}${c.safe.basis === "income" ? ", payday" : ""}`
          : `Bills to ${shortDate(c.safe.through)} need more than you have`
        : undefined,
      explain: "safe-to-spend",
    },
    {
      id: "income",
      label: "Income",
      group: "period",
      value: current ? current.income : null,
      unit: "money",
      missing,
      change: current && baseline ? flowChange(current.income, baseline.income, "good") : undefined,
      spark: recent.length > 1 ? { values: recent.map((x) => x.income), label: "Income, complete months" } : undefined,
      explain: "income",
    },
    {
      id: "spending",
      label: "Spending",
      group: "period",
      value: current ? current.spending : null,
      unit: "money",
      missing,
      note: current && current.pending ? `${current.pending} pending included` : undefined,
      change: current && baseline ? flowChange(current.spending, baseline.spending, "bad") : undefined,
      spark: recent.length > 1 ? { values: recent.map((x) => x.spending), label: "Spending, complete months" } : undefined,
      explain: "spending",
    },
    {
      id: "cash-flow",
      label: "Net cash flow",
      group: "period",
      value: current ? current.netCashFlow : null,
      unit: "money",
      missing,
      note: current ? `after ${m(current.emi)} EMIs, ${m(current.invested)} invested` : undefined,
      change: current && baseline ? flowChange(current.netCashFlow, baseline.netCashFlow, "good") : undefined,
      explain: "cash-flow",
    },
    {
      id: "savings-rate",
      label: "Savings rate",
      group: "period",
      value: current?.savingsRate ?? null,
      unit: "percent",
      missing: missing ?? (current && current.savingsRate === null ? "No income in this period." : undefined),
      note: current && current.savingsRate !== null ? `${m(current.saved)} kept of ${m(current.income)}` : undefined,
      change:
        current?.savingsRate != null && lastRate !== null
          ? { amount: (current.savingsRate - lastRate) * 100, pct: null, label: `vs ${Math.round(lastRate * 100)}% over the last ${Math.min(3, c.months.length)} months`, tone: current.savingsRate >= lastRate ? "good" : "bad", unit: "points" }
          : undefined,
      spark: recent.filter((x) => x.savingsRate !== null).length > 1 ? { values: recent.map((x) => (x.savingsRate ?? 0) * 100), label: "Savings rate, complete months" } : undefined,
      explain: "savings-rate",
    },
  ];
}

/* ───────────── Briefing ───────────── */

function buildBriefing(
  ws: Workspace,
  c: {
    fresh: Freshness;
    period: OverviewPeriod;
    movement: NetWorthMovement;
    spending: SpendingView | null;
    schedule: ObligationSchedule;
    projection: Projection;
    risks: AccountRisk[];
    active: Insight[];
    system: NumberSystem;
    nw: number;
  },
): Briefing {
  const m = (v: number) => formatBrief(v, c.system);
  const out: BriefPart[][] = [];
  const { fresh, period, movement: mv } = c;
  const behind = fresh.state === "stale" || fresh.state === "lagging";

  // With nothing recorded there is nothing to brief on; saying "all is well" would be a guess.
  if (ws.isEmpty) return { sentences: [["Nothing is recorded yet. Add an account and its balance to see where you stand; the rest builds from your transactions."]], calm: false };
  if (fresh.state === "empty") out.push(["No transactions are recorded yet, so spending, income and the outlook have nothing to go on."]);

  if (behind && fresh.lastActivity) {
    const empty = fresh.lastActivity < `${ws.month}-01`;
    out.push([
      "Your records end on ",
      { text: shortDate(fresh.lastActivity), tone: "strong", target: { kind: "explain", topic: "freshness" } },
      `, ${fresh.daysSince} days ago: `,
      empty ? `${formatMonth(ws.month, "MMMM")} has no figures yet, and balances are as of that day.` : `${formatMonth(ws.month, "MMMM")}'s figures are incomplete.`,
    ]);
  }

  // Position and movement: net worth and what moved it.
  if (mv.change !== null && mv.from) {
    const up = mv.change >= 0;
    const parts: BriefPart[] = [
      "Net worth is ",
      { text: m(mv.to.netWorth), tone: "strong", target: { kind: "explain", topic: "net-worth" } },
      up ? ", up " : ", down ",
      { text: `${m(Math.abs(mv.change))}${mv.pct !== null ? ` (${Math.abs(mv.pct).toFixed(1)}%)` : ""}`, tone: up ? "gain" : "loss", target: { kind: "explain", topic: "net-worth" } },
      ` since ${shortDate(mv.from.date)}`,
    ];
    const drivers = mv.drivers?.filter((d) => Math.sign(d.amount) === Math.sign(mv.change!) && Math.abs(d.amount) >= Math.abs(mv.change!) * 0.4) ?? [];
    const lead = drivers.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0];
    if (lead) {
      parts.push(
        lead.key === "unexplained"
          ? ", mostly from changes your records don't explain"
          : lead.key === "saved"
            ? up
              ? ", mostly from what you saved"
              : ", mostly because spending exceeded income"
            : lead.key === "growth"
              ? up
                ? ", mostly from investment growth"
                : ", mostly from falling investment values"
              : up
                ? ", mostly from higher property and gold values"
                : ", mostly from lower property, vehicle and gold values",
      );
    }
    parts.push(".");
    out.push(parts);
  } else if (!ws.isEmpty) {
    out.push(["Net worth is ", { text: m(c.nw), tone: "strong", target: { kind: "explain", topic: "net-worth" } }, "."]);
  }

  // Movement: spending against usual.
  const v = c.spending;
  if (period.hasData && v) {
    const subject =
      period.id === "90d"
        ? "Spending over the last 90 days"
        : period.id === "fy"
          ? "Spending this financial year"
          : period.partial || period.monthKey === ws.month
            ? `${formatMonth(period.monthKey!, "MMMM")} spending to the ${ordinal(parts(period.window.to).d)}`
            : `${formatMonth(period.monthKey!, "MMMM")} spending`;
    const target: DrillTarget = { kind: "explain", topic: "spending" };
    if (v.pace !== null && period.comparison) {
      const drivers = v.categories.filter((x) => (x.delta ?? 0) > 0).sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0)).slice(0, 2).map((x) => x.name);
      if (v.pace >= 1.1) {
        out.push([`${subject} is `, { text: `${Math.round((v.pace - 1) * 100)}% above`, tone: "loss", target }, " your usual pace", drivers.length ? `, mostly ${drivers.join(" and ")}.` : "."]);
      } else if (v.pace <= 0.9) {
        out.push([`${subject} is `, { text: `${Math.round((1 - v.pace) * 100)}% below`, tone: "gain", target }, " your usual pace, at ", { text: m(v.total), tone: "strong", target }, "."]);
      } else {
        out.push([`${subject} is in line with your usual pace, at `, { text: m(v.total), tone: "strong", target }, "."]);
      }
    } else if (v.total > 0) {
      out.push([`${subject}: `, { text: m(v.total), tone: "strong", target }, ". There is no earlier period on record to compare it with."]);
    }
  }

  // Attention and outlook: overdue bills and cash running short, the larger first; otherwise what is due and how well it is covered.
  const overdue = c.active.find((i) => (i.kind === "card-overdue" || i.kind === "bills-overdue") && i.confidence >= 0.8);
  const outlook: DrillTarget = { kind: "explain", topic: "outlook" };
  const overdueBills = c.schedule.items.filter((o) => o.status === "overdue");
  const pressingLines: { amount: number; parts: BriefPart[] }[] = [];
  if (overdue && overdueBills.length) {
    const total = overdueBills.reduce((sum, o) => sum + o.amount, 0);
    const largest = [...overdueBills].sort((a, b) => b.amount - a.amount)[0];
    pressingLines.push({
      amount: total,
      parts:
        overdueBills.length === 1
          ? [{ text: m(total), tone: "due", target: { kind: "explain", topic: "insight", key: overdue.id } }, ` is overdue: ${largest.name}.`]
          : [
              { text: m(total), tone: "due", target: { kind: "explain", topic: "obligations" } },
              ` is overdue across ${overdueBills.length} bills, the largest ${largest.name} at ${m(largest.amount)}.`,
            ],
    });
  }
  if (c.projection.shortfall) {
    const short = c.projection.shortfall;
    const at = c.projection.points.find((x) => x.date === short.date)!;
    const amount = at.expected < 0 ? -at.expected : short.amount;
    pressingLines.push({
      amount,
      parts: [
        at.expected < 0 ? "At your usual spending, cash runs short by " : "At your busiest recent pace, cash could run short by ",
        { text: m(amount), tone: "loss", target: outlook },
        ` around ${shortDate(short.date)}.`,
      ],
    });
  } else if (c.risks.length) {
    const r = c.risks[0];
    pressingLines.push({
      amount: r.shortBy,
      parts: [`${ws.ledgerAccountShort(r.accountId)} needs `, { text: m(r.shortBy), tone: "due", target: { kind: "inspect", ref: { kind: "account", id: r.accountId } } }, ` more before ${shortDate(r.date)} to cover its debits.`],
    });
  }
  if (pressingLines.length) {
    for (const line of pressingLines.sort((a, b) => b.amount - a.amount).slice(0, Math.max(1, 4 - out.length))) out.push(line.parts);
  } else if (c.schedule.cashOut > 0) {
    const cov = c.schedule.coverage;
    out.push([
      { text: m(c.schedule.cashOut), tone: "strong", target: { kind: "explain", topic: "obligations" } },
      " in bills, EMIs and SIPs is due over the next 30 days",
      cov !== null && cov >= 1 ? `; spendable cash of ${m(c.schedule.spendable)} covers it${cov >= 1.5 ? ` ${cov.toFixed(1)} times` : ", with little to spare"}.` : `, more than the ${m(c.schedule.spendable)} of spendable cash.`,
    ]);
  }

  const pressing = c.active.filter((i) => i.severity === "critical" || i.severity === "warning");
  const calm = !behind && fresh.state !== "empty" && !pressing.length;
  if (calm)
    out.push([
      !ws.commitments.length
        ? "Nothing unusual stands out. No bills or EMIs are recorded yet, so the outlook counts only your usual spending."
        : "Nothing needs your attention: bills are covered and nothing unusual stands out.",
    ]);
  return { sentences: out.slice(0, 4), calm };
}

/* ───────────── Debt ───────────── */

function debtSummary(ws: Workspace, txns: Transaction[], income: number): DebtSummary {
  const loans = ws.loans.map((l) => ({ l, s: ws.loanStatus(l.id) }));
  const cards = ws.cards.map((c) => ws.cardStatus(c.id, txns));
  const loanTotal = loans.reduce((s, x) => s + x.s.outstanding, 0);
  const cardTotal = cards.reduce((s, x) => s + Math.max(0, x.outstanding), 0);
  const active = loans.filter((x) => x.s.outstanding > 0);
  const emiPerMonth = active.reduce((s, x) => s + x.l.emi, 0);
  const yearOut = addMonths(ws.today, 12);
  const interestNext12 = active.reduce((s, x) => s + ws.loanSchedule(x.l.id).filter((r) => r.date > ws.today && r.date <= yearOut).reduce((a, r) => a + r.interest, 0), 0);
  const closing = active.filter((x) => x.s.endDate > ws.today).sort((a, b) => (a.s.endDate < b.s.endDate ? -1 : 1))[0];
  const limit = cards.reduce((s, x) => s + x.card.limit, 0);
  return {
    total: loanTotal + cardTotal,
    loans: loanTotal,
    cards: cardTotal,
    emiPerMonth,
    serviceRatio: income > 0 ? emiPerMonth / income : null,
    interestNext12,
    nextClosing: closing ? { loanId: closing.l.id, date: closing.s.endDate } : undefined,
    utilisation: limit > 0 ? cardTotal / limit : null,
    creditAvailable: cards.reduce((s, x) => s + Math.max(0, x.available), 0),
  };
}

/* ───────────── Recent transactions worth a look ───────────── */

function notableTransactions(ws: Workspace, txns: Transaction[], fresh: Freshness): NotableTxn[] {
  if (!fresh.lastActivity) return [];
  const since = addDays(fresh.through, -20);
  const seenBefore = new Set<string>();
  for (const t of txns) if (t.date < since && flowKind(t) === "spending") seenBefore.add(merchantKey(t.description));
  const sizes = new Map<string, number>();
  const amounts = new Map<string, number[]>();
  for (const t of txns) {
    if (t.type !== "expense" || t.date >= since || t.commitmentId) continue;
    const list = amounts.get(t.categoryId) ?? [];
    list.push(-t.amount);
    amounts.set(t.categoryId, list);
  }
  for (const [cat, list] of amounts) {
    const sorted = [...list].sort((a, b) => a - b);
    sizes.set(cat, Math.max(5000, 3 * sorted[Math.floor(sorted.length / 2)]));
  }
  const out: NotableTxn[] = [];
  const recent = txns.filter((t) => t.date >= since && t.date <= fresh.through).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.amount - b.amount));
  const isNewMerchant = (t: Transaction) => t.type === "expense" && !t.commitmentId && -t.amount >= 1000 && !seenBefore.has(merchantKey(t.description)) && seenBefore.size > 0;
  for (const t of recent) {
    const kind = flowKind(t);
    const reason: NotableTxn["reason"] | undefined =
      t.status === "pending"
        ? "pending"
        : kind === "income" && t.amount >= 1000
          ? "income"
          : t.type === "refund"
            ? "refund"
            : isOneOff(t, sizes)
              ? "large"
              : isNewMerchant(t)
                ? "new-merchant"
                : undefined;
    if (reason) out.push({ id: t.id, reason });
    if (out.length >= 8) break;
  }
  return out;
}

/* ───────────── Getting started ───────────── */

function setupSteps(ws: Workspace, txns: Transaction[], fresh: Freshness): SetupStep[] {
  const spendAccounts = ws.cashAccounts.filter((a) => a.liquid);
  return [
    {
      id: "account",
      label: "Add the account your salary comes into",
      why: "Balances, safe to spend and the outlook all start from your accounts.",
      done: spendAccounts.length > 0,
      action: { kind: "page", href: "/accounts" },
    },
    {
      id: "transactions",
      label: "Record a few weeks of transactions",
      why: "Spending pace and comparisons need a complete month to compare with.",
      done: fresh.completeMonths.length > 0,
      action: { kind: "new-transaction" },
    },
    {
      id: "income",
      label: "Record your income",
      why: "Savings rate and payday-based safe to spend need it.",
      done: txns.some((t) => flowKind(t) === "income"),
      action: { kind: "new-transaction" },
    },
    {
      id: "bills",
      label: "Set up your bills, EMIs and SIPs",
      why: "The outlook and the obligations list come from them.",
      done: ws.commitments.length > 0,
      action: { kind: "page", href: "/calendar" },
    },
    {
      id: "budget",
      label: "Set monthly budgets for your spending categories",
      why: "Budget risks are flagged before a category runs over.",
      done: ws.categories.some((c) => c.budget),
      action: { kind: "page", href: "/budget" },
    },
    {
      id: "emergency",
      label: "Set an emergency fund goal",
      why: "Cash held for it is kept out of what is safe to spend.",
      done: ws.goals.some((g) => g.kind === "emergency"),
      action: { kind: "page", href: "/goals" },
    },
  ];
}

/** Days until `date`, from the overview's today. */
export const daysUntil = (o: Pick<Overview, "today">, date: ISODate) => diffDays(date, o.today);

export type { DrillTarget, ExplainTopic, Insight };
