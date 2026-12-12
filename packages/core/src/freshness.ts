/**
 * How current a workspace's records are (CONSTITUTION.md, Article 2). Every
 * period figure is only as good as the records behind it: a month with no
 * transactions recorded is unknown, not zero. Pure.
 */
import { addMonths, diffDays, monthOf } from "./format";
import { median, monthWindow } from "./flows";
import type { AssetClass, ISODate, MonthKey, Transaction } from "./types";
import { monthRange, type Workspace } from "./workspace";

export type FreshnessState = "empty" | "current" | "lagging" | "stale";

export interface Freshness {
  state: FreshnessState;
  today: ISODate;
  /** The latest day with a recorded transaction. */
  lastActivity?: ISODate;
  daysSince?: number;
  /** Period figures are complete up to this day: today while records are current, else the last day with activity. */
  through: ISODate;
  ledgerStart: ISODate;
  /** Months before this one that the ledger covers from the 1st to the last day and that have activity, oldest first. */
  completeMonths: MonthKey[];
  /** The latest activity on each ledger account and card. */
  accountActivity: Record<string, ISODate>;
  /** Holdings whose value is older than its kind allows: a week for market prices, four months for provident and pension funds. */
  valuations: { stale: number; value: number; oldest?: ISODate };
  /** The last month-end net worth on record, and the months after it that have none. */
  lastSnapshot?: MonthKey;
  missingSnapshots: MonthKey[];
}

const SLOW_CLASSES: readonly AssetClass[] = ["retirement", "debt"];

export function freshness(ws: Workspace, txns: Transaction[]): Freshness {
  const today = ws.today;
  const accountActivity: Record<string, ISODate> = {};
  let lastActivity: ISODate | undefined;
  const activeDays = new Set<ISODate>();
  for (const t of txns) {
    if (t.date > today) continue;
    if (!lastActivity || t.date > lastActivity) lastActivity = t.date;
    for (const id of [t.accountId, t.counterpartyId]) {
      if (id && (!accountActivity[id] || t.date > accountActivity[id])) accountActivity[id] = t.date;
    }
    activeDays.add(t.date);
  }

  let state: FreshnessState = "empty";
  let daysSince: number | undefined;
  if (lastActivity) {
    daysSince = diffDays(today, lastActivity);
    // How often this ledger usually has activity: the median gap between active days in the 90 days before the last one.
    const recent = [...activeDays].filter((d) => diffDays(lastActivity!, d) <= 90).sort();
    const gaps = recent.slice(1).map((d, i) => diffDays(d, recent[i]));
    const gap = recent.length >= 5 ? (median(gaps) ?? 3) : 3;
    state = daysSince > Math.max(7, 4 * gap) ? "stale" : daysSince > Math.max(3, 2 * gap) ? "lagging" : "current";
  }
  const through = state === "current" || !lastActivity ? today : lastActivity;

  const month = monthOf(today);
  const activeMonths = new Set([...activeDays].map(monthOf));
  const completeMonths = ws.ledgerStart < `${month}-01`
    ? monthRange(monthOf(ws.ledgerStart), monthOf(addMonths(`${month}-01`, -1))).filter(
        (m) => `${m}-01` >= ws.ledgerStart && monthWindow(m).to <= through && activeMonths.has(m),
      )
    : [];

  const valuations = { stale: 0, value: 0, oldest: undefined as ISODate | undefined };
  for (const h of ws.holdings) {
    if (!h.valuedOn) continue;
    const limit = SLOW_CLASSES.includes(h.assetClass) ? 120 : 7;
    if (diffDays(today, h.valuedOn) <= limit) continue;
    valuations.stale += 1;
    valuations.value += h.current;
    if (!valuations.oldest || h.valuedOn < valuations.oldest) valuations.oldest = h.valuedOn;
  }

  // The history ends with today's figures; the month-ends before it are what is on record.
  const snapshots = ws.netWorthHistory(txns).slice(0, -1).map((s) => s.month).filter((m) => m < month).sort();
  const lastSnapshot = snapshots[snapshots.length - 1];
  const lastMonth = monthOf(addMonths(`${month}-01`, -1));
  const missingSnapshots = lastSnapshot && lastSnapshot < lastMonth ? monthRange(monthOf(addMonths(`${lastSnapshot}-01`, 1)), lastMonth) : [];

  return {
    state,
    today,
    lastActivity,
    daysSince,
    through,
    ledgerStart: ws.ledgerStart,
    completeMonths,
    accountActivity,
    valuations,
    lastSnapshot,
    missingSnapshots,
  };
}
