"use client";

import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import type { Kpi, Overview } from "@myfinancespace/core/overview";
import { formatDate, formatMoney, formatPct } from "@myfinancespace/core/format";
import { Money } from "@/components/ui/money";
import { cx } from "@/components/ui/cx";
import { Sparkline } from "@/components/charts/Sparkline";
import { usePrefs, useUI } from "@/components/workspace/state";

const day = (iso: string) => formatDate(iso, "d MMM").replace(/^0/, "");

/**
 * The instrument panel. Balances on the left are as of the last day with
 * records; flows on the right are for the chosen period, each compared
 * with the same stretch of earlier months, never a part month with a whole one.
 */
export function KpiStrip({ ov }: { ov: Overview }) {
  const now = ov.kpis.filter((k) => k.group === "now");
  const flows = ov.kpis.filter((k) => k.group === "period");
  const f = ov.freshness;
  const asOf = f.state === "current" || !f.lastActivity ? "Today" : `As of ${day(f.through)}`;
  return (
    <div className="grid gap-px border-t border-rule bg-rule @6xl:grid-cols-[3fr_4fr] [&>*]:bg-paper">
      <KpiGroup title={asOf} hint="Balances" items={now} className="grid-cols-2 [&>*:first-child]:col-span-2 @xl:grid-cols-3 @xl:[&>*:first-child]:col-span-1" />
      <KpiGroup
        title={ov.period.label}
        hint={ov.period.comparison ? `vs ${ov.period.comparison.label}` : ov.period.hasData ? "No earlier period to compare with" : undefined}
        items={flows}
        className="grid-cols-2 @3xl:grid-cols-4"
        shared={ov.period.comparison ? `vs ${ov.period.comparison.label}` : undefined}
      />
    </div>
  );
}

function KpiGroup({ title, hint, items, className, shared }: { title: string; hint?: string; items: Kpi[]; className?: string; shared?: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-baseline gap-2 border-b border-rule px-4 pt-2 pb-1.5 md:px-5">
        <span className="text-xs font-semibold text-ink-2">{title}</span>
        {hint && <span className="truncate text-xs text-ink-3">{hint}</span>}
      </div>
      <div className={cx("grid gap-px bg-rule [&>*]:bg-paper", className)}>
        {items.map((k) => (
          <KpiCell key={k.id} kpi={k} hideLabel={k.change?.label === shared} />
        ))}
      </div>
    </div>
  );
}

function KpiCell({ kpi, hideLabel }: { kpi: Kpi; hideLabel?: boolean }) {
  const { inspect } = useUI();
  const { prefs } = usePrefs();
  const c = kpi.change;
  const Arrow = c && c.amount < 0 ? ArrowDownRight : ArrowUpRight;
  const changeText = c
    ? c.unit === "points"
      ? `${c.amount >= 0 ? "+" : "−"}${Math.abs(c.amount).toFixed(1)} pts`
      : formatMoney(c.amount, { system: prefs.numberSystem, compact: Math.abs(c.amount) >= 100000, sign: "always" })
    : "";
  return (
    <button
      type="button"
      onClick={() => inspect({ kind: "explain", id: kpi.explain })}
      className="group flex min-w-0 flex-col px-4 py-3 text-left transition-colors hover:bg-paper-2 md:px-5"
      aria-label={`${kpi.label}: how it is worked out`}
    >
      <span className="label group-hover:text-ink-2">{kpi.label}</span>
      <span className="mt-1 flex items-end justify-between gap-3">
        <span className={cx("figure text-[26px] whitespace-nowrap", kpi.value === null ? "text-ink-3" : "text-ink")}>
          {kpi.value === null ? "—" : kpi.unit === "percent" ? formatPct(kpi.value * 100, { decimals: 0 }) : <Money value={kpi.value} compact="pref" />}
        </span>
        {kpi.spark && <Sparkline values={kpi.spark.values} label={kpi.spark.label} className="mb-1 w-16 shrink-0" />}
      </span>
      {c && (
        <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1 text-xs">
          <span className={cx("inline-flex items-center gap-0.5 font-semibold", c.tone === "good" ? "text-green" : c.tone === "bad" ? "text-red" : "text-ink-2")}>
            {Math.abs(c.amount) >= 0.5 && <Arrow size={13} strokeWidth={2.4} aria-hidden />}
            <span className="num">{changeText}</span>
            {c.pct !== null && Math.abs(c.pct) < 1000 && <span className="num font-medium">({formatPct(c.pct, { sign: true })})</span>}
          </span>
          {!hideLabel && <span className="text-ink-3">{c.label}</span>}
        </span>
      )}
      {(kpi.value === null ? kpi.missing : kpi.note) && <span className="mt-0.5 text-xs text-ink-3">{kpi.value === null ? kpi.missing : kpi.note}</span>}
    </button>
  );
}
