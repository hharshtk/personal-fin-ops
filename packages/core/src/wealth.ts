/**
 * Why net worth moved (CONSTITUTION.md, Article 2). A net worth change is the
 * sum of what you saved from income, how your investments and assets were
 * revalued, and anything your records don't explain. Moving money between
 * your own accounts, buying investments and repaying principal change the
 * mix of what you own, never its total, so none of them count as wealth
 * created. Pure.
 */
import { addDays, addMonths, daysInMonth, monthOf, parts } from "./format";
import { flowsIn, type InterestOf } from "./flows";
import type { Freshness } from "./freshness";
import type { ISODate, MonthKey, Transaction } from "./types";
import type { Workspace } from "./workspace";

export type ComponentKey = "cash" | "investments" | "retirement" | "realEstate" | "vehicles" | "gold" | "liabilities";

export interface WealthComponent {
  key: ComponentKey;
  label: string;
  from: number;
  to: number;
  /** For liabilities, a fall is good: change is to − from as for the rest. */
  change: number;
}

export type DriverKey = "saved" | "growth" | "revaluation" | "unexplained";

export interface WealthDriver {
  key: DriverKey;
  label: string;
  amount: number;
}

export interface NetWorthMovement {
  /** The last month-end on record, if any. */
  from: { month: MonthKey; date: ISODate; netWorth: number } | null;
  to: { date: ISODate; netWorth: number };
  change: number | null;
  pct: number | null;
  components: WealthComponent[];
  /** Null when the ledger doesn't reach back to the start of the span. */
  drivers: WealthDriver[] | null;
  /** Where the money saved from income went, from the ledger. */
  savedWentTo: { invested: number; principal: number; assets: number; cash: number } | null;
  /** The ledger figures behind the drivers. */
  ledger: { from: ISODate; to: ISODate; income: number; spending: number; interest: number; contributions: number; assetPurchases: number } | null;
  /** Month-end net worth, oldest first, then today's (partial). */
  trend: { month: MonthKey; netWorth: number; partial: boolean }[];
  missingMonths: MonthKey[];
}

export const COMPONENT_LABELS: Record<ComponentKey, string> = {
  cash: "Cash & deposits",
  investments: "Investments",
  retirement: "Retirement funds",
  realEstate: "Property",
  vehicles: "Vehicles",
  gold: "Gold (physical)",
  liabilities: "Loans & cards",
};

const monthEnd = (m: MonthKey) => {
  const { y, m: mm } = parts(`${m}-01`);
  return `${m}-${String(daysInMonth(y, mm)).padStart(2, "0")}`;
};

/** Net worth now against the last month-end on record, and the drivers of the change. */
export function netWorthMovement(ws: Workspace, txns: Transaction[], fresh: Freshness, interestOf: InterestOf): NetWorthMovement {
  const hist = ws.netWorthHistory(txns);
  const now = hist[hist.length - 1];
  const prev = hist.length > 1 ? hist[hist.length - 2] : undefined;
  const trend = hist.map((h, i) => ({ month: h.month, netWorth: h.netWorth, partial: i === hist.length - 1 }));
  const to = { date: ws.today, netWorth: now.netWorth };
  if (!prev) {
    return { from: null, to, change: null, pct: null, components: [], drivers: null, savedWentTo: null, ledger: null, trend, missingMonths: [] };
  }

  const keys: ComponentKey[] = ["cash", "investments", "retirement", "realEstate", "vehicles", "gold", "liabilities"];
  const components = keys.map((key) => ({ key, label: COMPONENT_LABELS[key], from: prev[key], to: now[key], change: now[key] - prev[key] }));
  const change = now.netWorth - prev.netWorth;
  const fromDate = monthEnd(prev.month);
  const start = addDays(fromDate, 1);

  let drivers: WealthDriver[] | null = null;
  let savedWentTo: NetWorthMovement["savedWentTo"] = null;
  let ledger: NetWorthMovement["ledger"] = null;
  if (ws.ledgerStart <= start && fresh.through >= start) {
    const w = { from: start, to: fresh.through };
    const f = flowsIn(txns, w, interestOf);
    let contributions = 0,
      assetPurchases = 0;
    for (const t of txns) {
      if (t.type !== "investment" || t.date < w.from || t.date > w.to) continue;
      if (t.link?.kind === "asset") assetPurchases -= t.amount;
      // Deposits are cash: an installment into one moves money within cash.
      else if (t.link?.kind !== "account") contributions -= t.amount;
    }
    const delta = (k: ComponentKey) => now[k] - prev[k];
    const growth = delta("investments") + delta("retirement") - contributions;
    const revaluation = delta("realEstate") + delta("vehicles") + delta("gold") - assetPurchases;
    const unexplained = change - f.saved - growth - revaluation;
    drivers = [
      { key: "saved", label: "Saved from income", amount: f.saved },
      { key: "growth", label: "Investment growth", amount: growth },
      { key: "revaluation", label: "Property, vehicle & gold values", amount: revaluation },
      { key: "unexplained", label: "Not explained by your records", amount: unexplained },
    ];
    const principal = f.emi - f.interest;
    savedWentTo = { invested: f.invested - assetPurchases, principal, assets: assetPurchases, cash: f.saved - (f.invested - assetPurchases) - principal - assetPurchases };
    ledger = { from: w.from, to: w.to, income: f.income, spending: f.spending, interest: f.interest, contributions, assetPurchases };
  }

  return {
    from: { month: prev.month, date: fromDate, netWorth: prev.netWorth },
    to,
    change,
    pct: prev.netWorth ? (change / Math.abs(prev.netWorth)) * 100 : null,
    components,
    drivers,
    savedWentTo,
    ledger,
    trend,
    missingMonths: fresh.missingSnapshots,
  };
}

/** The month before `m`. */
export const previousMonth = (m: MonthKey) => monthOf(addMonths(`${m}-01`, -1));
