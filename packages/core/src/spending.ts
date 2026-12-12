/**
 * Where money is going, and whether that is usual (CONSTITUTION.md, Article
 * 2). Every comparison is like for like: a month so far against the same days
 * of earlier months, never against whole months. Pure.
 */
import { daysInMonth, diffDays, monthOf, parts } from "./format";
import { cumulativeSpending, flowKind, median, merchantKey, merchantLabel, spendingBy, type DayWindow } from "./flows";
import type { ISODate, MonthKey, Transaction } from "./types";
import type { Workspace } from "./workspace";

export interface CategorySpend {
  id: string;
  name: string;
  amount: number;
  /** The average over the comparison spans; null without one. */
  baseline: number | null;
  delta: number | null;
  budget?: number;
  /** For a month in progress: what you have spent plus what you usually spend in the rest of the month. */
  projected: number | null;
  count: number;
  txnIds: string[];
}

export interface MerchantSpend {
  key: string;
  label: string;
  amount: number;
  baseline: number | null;
  delta: number | null;
  count: number;
  categoryId: string;
  txnIds: string[];
}

export interface SpendingView {
  window: DayWindow;
  total: number;
  baseline: number | null;
  /** Spending against the baseline: 1.14 is 14% above usual. Null without a baseline. */
  pace: number | null;
  categories: CategorySpend[];
  merchants: MerchantSpend[];
  /** Bills you set up (recurring), large one-off purchases, and everything else. */
  split: { recurring: number; oneOff: number; everyday: number };
  oneOffIds: string[];
  /** For a month: spending by day, cumulative, against the average of the comparison months. */
  curve: { month: MonthKey; actual: (number | null)[]; typical: number[] | null; budget: number | null } | null;
  /** For a month in progress: where it is heading at the usual pace. */
  projected: { expected: number; typicalMonth: number } | null;
  pendingAmount: number;
}

/** A purchase this big counts as a one-off: at least ₹5,000 and three times the usual size in its category. */
function oneOffThreshold(txns: Transaction[], before: ISODate): Map<string, number> {
  const sizes = new Map<string, number[]>();
  for (const t of txns) {
    if (t.type !== "expense" || t.date >= before || t.commitmentId) continue;
    const list = sizes.get(t.categoryId);
    if (list) list.push(-t.amount);
    else sizes.set(t.categoryId, [-t.amount]);
  }
  const out = new Map<string, number>();
  for (const [cat, list] of sizes) out.set(cat, Math.max(5000, 3 * (median(list) ?? 0)));
  return out;
}

export function isOneOff(t: Transaction, thresholds: Map<string, number>): boolean {
  return t.type === "expense" && !t.commitmentId && -t.amount >= (thresholds.get(t.categoryId) ?? 5000);
}

/**
 * Spending in `window` by category and merchant, against `comparisons`
 * (spans of the same length in earlier months). `monthInProgress` adds a
 * pace curve and a projection for a month that hasn't ended.
 */
export function spendingView(
  ws: Workspace,
  txns: Transaction[],
  window: DayWindow,
  comparisons: DayWindow[],
  { monthInProgress, curveMonth, comparisonMonths = [] }: { monthInProgress?: boolean; curveMonth?: MonthKey; comparisonMonths?: MonthKey[] } = {},
): SpendingView {
  const byCat = spendingBy(txns, window, (t) => t.categoryId);
  const byMerchant = spendingBy(txns, window, (t) => merchantKey(t.description), (t) => merchantLabel(t.description));
  const baseCats = comparisons.map((w) => new Map(spendingBy(txns, w, (t) => t.categoryId).map((l) => [l.key, l.amount])));
  const baseMerch = comparisons.map((w) => new Map(spendingBy(txns, w, (t) => merchantKey(t.description)).map((l) => [l.key, l.amount])));
  // A window where refunds outweighed purchases counts as nothing spent, not as negative spending.
  const avg = (maps: Map<string, number>[], key: string) => (maps.length ? maps.reduce((s, m) => s + Math.max(0, m.get(key) ?? 0), 0) / maps.length : null);

  // Whole-month spending by category in the comparison months, to project the rest of a month in progress.
  const fullMonths = comparisonMonths.map((m) => {
    const { y, m: mm } = parts(`${m}-01`);
    return new Map(spendingBy(txns, { from: `${m}-01`, to: `${m}-${String(daysInMonth(y, mm)).padStart(2, "0")}` }, (t) => t.categoryId).map((l) => [l.key, l.amount]));
  });

  const catIds = new Set([...byCat.map((l) => l.key), ...baseCats.flatMap((m) => [...m.keys()])]);
  const categories: CategorySpend[] = [...catIds]
    .map((id) => {
      const line = byCat.find((l) => l.key === id);
      const amount = line?.amount ?? 0;
      const baseline = avg(baseCats, id);
      const typicalMonth = avg(fullMonths, id);
      const cat = ws.getCategory(id);
      return {
        id,
        name: cat.name,
        amount,
        baseline,
        delta: baseline === null ? null : amount - baseline,
        budget: cat.budget,
        projected: monthInProgress && baseline !== null && typicalMonth !== null ? amount + Math.max(0, typicalMonth - baseline) : null,
        count: line?.count ?? 0,
        txnIds: line?.txnIds ?? [],
      };
    })
    .filter((c) => c.amount > 0 || (c.baseline ?? 0) > 0)
    .sort((a, b) => b.amount - a.amount || (b.baseline ?? 0) - (a.baseline ?? 0));

  const catOf = new Map<string, string>();
  for (const t of txns) if (flowKind(t) === "spending" && t.date >= window.from && t.date <= window.to) catOf.set(merchantKey(t.description), t.categoryId);
  const merchants: MerchantSpend[] = byMerchant.slice(0, 12).map((l) => {
    const baseline = avg(baseMerch, l.key);
    return { key: l.key, label: l.label, amount: l.amount, baseline, delta: baseline === null ? null : l.amount - baseline, count: l.count, categoryId: catOf.get(l.key) ?? "", txnIds: l.txnIds };
  });

  const thresholds = oneOffThreshold(txns, window.from);
  let recurring = 0,
    oneOff = 0,
    everyday = 0,
    pendingAmount = 0;
  const oneOffIds: string[] = [];
  for (const t of txns) {
    if (flowKind(t) !== "spending" || t.date < window.from || t.date > window.to) continue;
    const amt = -t.amount;
    if (t.status === "pending") pendingAmount += amt;
    if (t.commitmentId) recurring += amt;
    else if (isOneOff(t, thresholds)) {
      oneOff += amt;
      oneOffIds.push(t.id);
    } else everyday += amt;
  }

  const total = byCat.reduce((s, l) => s + l.amount, 0);
  const baseline = comparisons.length ? baseCats.reduce((s, m) => s + [...m.values()].reduce((a, b) => a + b, 0), 0) / comparisons.length : null;

  let curve: SpendingView["curve"] = null;
  if (curveMonth) {
    const actual = cumulativeSpending(txns, curveMonth, window.to);
    const lengths = actual.length;
    const series = comparisonMonths.map((m) => cumulativeSpending(txns, m, `${m}-31`));
    const typical = series.length
      ? Array.from({ length: lengths }, (_, i) => series.reduce((s, x) => s + (x[Math.min(i + 1, x.length) - 1] ?? 0), 0) / series.length)
      : null;
    const budget = ws.categories.reduce((s, c) => s + (c.budget ?? 0), 0);
    curve = { month: curveMonth, actual, typical, budget: budget || null };
  }

  let projected: SpendingView["projected"] = null;
  if (monthInProgress && fullMonths.length && baseline !== null) {
    const typicalMonth = fullMonths.reduce((s, m) => s + [...m.values()].reduce((a, b) => a + b, 0), 0) / fullMonths.length;
    projected = { expected: total + Math.max(0, typicalMonth - baseline), typicalMonth };
  }

  return {
    window,
    total,
    baseline,
    pace: baseline && baseline > 0 ? total / baseline : null,
    categories,
    merchants,
    split: { recurring, oneOff, everyday },
    oneOffIds,
    curve,
    projected,
    pendingAmount,
  };
}

/* ───────────── One category this month ───────────── */

export interface CategoryPace {
  categoryId: string;
  month: MonthKey;
  spent: number;
  budget?: number;
  /** Days of the month with records, and days left after them. */
  elapsed: number;
  daysLeft: number;
  /** Rupees a day so far. */
  perDay: number;
  /** What is left of the budget, and how much a day that allows. */
  remaining?: number;
  allowancePerDay?: number;
  /** Spent plus what the comparison months usually added in the rest of the month. */
  projected: number | null;
  /** The comparison months' average by this day, and for the whole month. */
  usualByNow: number | null;
  usualMonth: number | null;
  months: MonthKey[];
  byMerchant: { label: string; amount: number; count: number }[];
  txnIds: string[];
}

/** Spending velocity and remaining allowance for one category in the month containing `through`. */
export function categoryPace(ws: Workspace, txns: Transaction[], categoryId: string, through: ISODate, months: readonly MonthKey[]): CategoryPace {
  const month = monthOf(through);
  const { y, m } = parts(`${month}-01`);
  const dim = daysInMonth(y, m);
  const elapsed = parts(through).d;
  const window = { from: `${month}-01`, to: through };
  const inCat = (t: Transaction) => t.categoryId === categoryId;
  const lines = spendingBy(txns.filter(inCat), window, (t) => merchantKey(t.description), (t) => merchantLabel(t.description));
  const spent = lines.reduce((s, l) => s + l.amount, 0);
  const comparison = months.slice(-3);
  const sumIn = (w: DayWindow) => spendingBy(txns.filter(inCat), w, () => "all").reduce((s, l) => s + l.amount, 0);
  const usualByNow = comparison.length
    ? comparison.reduce((s, mm) => {
        const p = parts(`${mm}-01`);
        return s + sumIn({ from: `${mm}-01`, to: `${mm}-${String(Math.min(elapsed, daysInMonth(p.y, p.m))).padStart(2, "0")}` });
      }, 0) / comparison.length
    : null;
  const usualMonth = comparison.length
    ? comparison.reduce((s, mm) => {
        const p = parts(`${mm}-01`);
        return s + sumIn({ from: `${mm}-01`, to: `${mm}-${String(daysInMonth(p.y, p.m)).padStart(2, "0")}` });
      }, 0) / comparison.length
    : null;
  const budget = ws.getCategory(categoryId).budget;
  const daysLeft = dim - elapsed;
  const remaining = budget === undefined ? undefined : budget - spent;
  return {
    categoryId,
    month,
    spent,
    budget,
    elapsed,
    daysLeft,
    perDay: elapsed ? spent / elapsed : 0,
    remaining,
    allowancePerDay: remaining !== undefined && daysLeft > 0 ? Math.max(0, remaining) / daysLeft : undefined,
    projected: usualByNow !== null && usualMonth !== null ? spent + Math.max(0, usualMonth - usualByNow) : null,
    usualByNow,
    usualMonth,
    months: comparison,
    byMerchant: lines.map((l) => ({ label: l.label, amount: l.amount, count: l.count })),
    txnIds: lines.flatMap((l) => l.txnIds),
  };
}

/** Days from `from` to `to`, both counted. */
export const spanDays = (from: ISODate, to: ISODate) => diffDays(to, from) + 1;
