"use client";

import Link from "next/link";
import type { Overview } from "@myfinancespace/core/overview";
import type { NetWorthMovement } from "@myfinancespace/core/wealth";
import { formatDate, formatMonth } from "@myfinancespace/core/format";
import { Delta, Money } from "@/components/ui/money";
import { Section } from "@/components/ui/primitives";
import { TrendChart } from "@/components/charts/TrendChart";
import { Waterfall } from "@/components/charts/Waterfall";
import { useUI } from "@/components/workspace/state";

const day = (iso: string) => formatDate(iso, "d MMM").replace(/^0/, "");

/** Net worth, and what moved it: saving, market growth, revaluation and what the records can't explain. */
export function WealthPanel({ ov, className }: { ov: Overview; className?: string }) {
  const mv = ov.movement;
  const { inspect } = useUI();
  return (
    <Section
      id="wealth"
      className={className}
      title="Net worth"
      meta={mv.from ? `since ${day(mv.from.date)}` : undefined}
      actions={
        <Link href="/net-worth" className="text-xs font-medium text-pen hover:underline">
          Net worth
        </Link>
      }
      bodyClassName="px-4 pb-4 md:px-5"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <button type="button" className="figure text-[28px] text-ink hover:text-pen" onClick={() => inspect({ kind: "explain", id: "net-worth" })}>
          <Money value={mv.to.netWorth} compact="pref" />
        </button>
        {mv.change !== null && <Delta value={mv.change} pct={mv.pct ?? undefined} className="text-sm" />}
      </div>
      {mv.trend.length > 1 && (
        <TrendChart
          className="mt-3"
          height={84}
          label={`Net worth by month end, ${formatMonth(mv.trend[0].month, "MMM yyyy")} to now`}
          xEvery={Math.max(1, Math.ceil(mv.trend.length / 5))}
          points={mv.trend.map((t) => ({
            label: t.partial ? "Now" : formatMonth(t.month, "MMM"),
            title: t.partial ? `As of ${day(mv.to.date)}` : formatMonth(t.month, "MMMM yyyy"),
            value: t.netWorth,
          }))}
        />
      )}
      <Drivers mv={mv} />
    </Section>
  );
}

export function Drivers({ mv, compact, heading = true }: { mv: NetWorthMovement; compact?: boolean; heading?: boolean }) {
  if (!mv.drivers || mv.change === null || !mv.from) {
    return (
      <p className="mt-3 text-xs text-ink-3">
        The change can be broken down once a month-end net worth is on record; it is recorded at the end of each month.
      </p>
    );
  }
  const w = mv.savedWentTo;
  return (
    <div className={heading ? "mt-4" : "mt-1"}>
      {heading && <h3 className="mb-1 text-sm font-semibold text-ink">{`What moved it since ${day(mv.from.date)}`}</h3>}
      <Waterfall
        steps={mv.drivers.map((d) => ({
          key: d.key,
          label: d.label,
          amount: d.amount,
          tone: d.key === "unexplained" ? "neutral" : "gain",
        }))}
        total={{ label: "Change", amount: mv.change }}
      />
      {!compact && w && (
        <p className="mt-2 text-xs text-ink-3">
          Transfers between your accounts, investment purchases and loan principal move money without changing net worth, so they are not counted as drivers. Of what you saved,{" "}
          <Money value={w.invested} compact className="text-ink-2" /> went into investments, <Money value={w.principal} compact className="text-ink-2" /> paid down loans,{" "}
          <Money value={w.assets} compact className="text-ink-2" /> bought assets, and cash balances {w.cash < 0 ? "fell" : "rose"} by{" "}
          <Money value={Math.abs(w.cash)} compact className="text-ink-2" />.
        </p>
      )}
      {mv.missingMonths.length > 0 && (
        <p className="mt-2 text-xs text-amber">{`No month-end figure for ${mv.missingMonths.map((m) => formatMonth(m, "MMM yyyy")).join(", ")}; the change is measured from the last one on record.`}</p>
      )}
    </div>
  );
}
