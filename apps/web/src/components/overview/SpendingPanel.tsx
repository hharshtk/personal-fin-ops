"use client";

import Link from "next/link";
import { useState } from "react";
import type { Overview } from "@myfinancespace/core/overview";
import type { CategorySpend } from "@myfinancespace/core/spending";
import { formatMonth } from "@myfinancespace/core/format";
import { Money } from "@/components/ui/money";
import { Legend, Section } from "@/components/ui/primitives";
import { cx } from "@/components/ui/cx";
import { PaceChart } from "@/components/charts/PaceChart";
import { usePrefs, useUI } from "@/components/workspace/state";
import { drillHref } from "./useOverview";

const span = (months: string[]) =>
  months.length === 0 ? "" : months.length === 1 ? formatMonth(months[0], "MMM") : `${formatMonth(months[0], "MMM")}–${formatMonth(months[months.length - 1], "MMM")}`;

/** Where the money went in the chosen period, ranked, against what is usual by the same day. */
export function SpendingPanel({ ov, className }: { ov: Overview; className?: string }) {
  const v = ov.spending;
  const { inspect } = useUI();
  const [more, setMore] = useState(false);
  const period = ov.period;
  const txHref = drillHref({ kind: "transactions", filter: { period: "custom", from: period.window.from, to: period.window.to } });

  if (!v) {
    return (
      <Section id="spending" className={className} title="Spending" meta={period.label} bodyClassName="px-4 pb-5 md:px-5">
        <p className="text-sm text-ink-3">
          {ov.freshness.lastActivity ? `No transactions are recorded for ${period.label} yet, so there is nothing to show; this is not the same as spending nothing.` : "Spending appears here once transactions are recorded."}
        </p>
      </Section>
    );
  }

  const cats = v.categories.filter((c) => c.amount > 0 || (c.baseline ?? 0) > 0);
  const top = more ? cats : cats.slice(0, 7);
  const scale = Math.max(1, ...cats.map((c) => Math.max(c.amount, c.baseline ?? 0)));
  const months = period.comparison?.months ?? [];
  const usual = period.comparison ? (period.monthInProgress ? `Usual (${span(months)})` : "Usual") : undefined;
  const diff = v.baseline !== null ? v.total - v.baseline : null;
  const merchants = v.merchants.filter((m) => m.amount > 0).slice(0, 5);
  const splitTotal = v.split.recurring + v.split.everyday + v.split.oneOff;

  return (
    <Section
      id="spending"
      className={className}
      title="Spending"
      meta={period.label}
      actions={
        <>
          <Link href="/budget" className="text-xs font-medium text-pen hover:underline">
            Budget
          </Link>
          {txHref && (
            <Link href={txHref} className="ml-2 text-xs font-medium text-pen hover:underline">
              Transactions
            </Link>
          )}
        </>
      }
      bodyClassName="px-4 pb-4 md:px-5"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <button type="button" className="figure text-[28px] text-ink hover:text-pen" onClick={() => inspect({ kind: "explain", id: "spending" })}>
          <Money value={v.total} compact="pref" />
        </button>
        {diff !== null && v.baseline !== null && (
          <span className="text-sm text-ink-2">
            {Math.abs(diff) < Math.max(500, v.baseline * 0.03) ? (
              <>in line with the usual <Money value={v.baseline} compact /></>
            ) : (
              <>
                <Money value={Math.abs(diff)} compact className="font-semibold text-ink" /> {diff > 0 ? "more" : "less"} than the usual{" "}
                <Money value={v.baseline} compact />
              </>
            )}
            <span className="text-ink-3">{period.comparison ? ` · ${period.comparison.label}` : ""}</span>
          </span>
        )}
        {v.projected && (
          <span className="text-xs text-ink-3">
            Heading for about <Money value={v.projected.expected} compact className="font-semibold text-ink-2" /> by month end
          </span>
        )}
      </div>
      {v.pendingAmount > 0 && (
        <p className="mt-1 text-xs text-ink-3">
          Includes <Money value={v.pendingAmount} /> still pending.
        </p>
      )}

      <div className="mt-4 grid gap-x-8 gap-y-5 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="mb-1.5 flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-ink">By category</h3>
            {usual && <Legend items={[{ label: usual, color: "var(--ink)", shape: "line" }]} />}
          </div>
          <ul>
            {top.map((c) => (
              <CategoryBar key={c.id} c={c} scale={scale} onOpen={() => inspect({ kind: "category", id: c.id })} />
            ))}
          </ul>
          {cats.length > 7 && (
            <button type="button" className="mt-1 text-xs font-semibold text-pen hover:underline" onClick={() => setMore((x) => !x)}>
              {more ? "Show fewer" : `Show ${cats.length - 7} more`}
            </button>
          )}
        </div>

        <div className="min-w-0 space-y-5">
          {v.curve && period.monthKey && <PaceChart curve={v.curve} usualLabel={usual ?? "Usual"} />}
          {splitTotal > 0 && (
            <div>
              <h3 className="mb-1.5 text-sm font-semibold text-ink">What kind of spending</h3>
              <SplitBar
                parts={[
                  { key: "recurring", label: "Recurring", value: v.split.recurring, color: "var(--c1)" },
                  { key: "everyday", label: "Everyday", value: v.split.everyday, color: "var(--c3)" },
                  { key: "oneOff", label: "One-off", value: v.split.oneOff, color: "var(--c2)" },
                ]}
              />
            </div>
          )}
          {merchants.length > 0 && (
            <div>
              <h3 className="mb-1 text-sm font-semibold text-ink">Top merchants</h3>
              <ul>
                {merchants.map((m) => (
                  <li key={m.key}>
                    <button
                      type="button"
                      onClick={() => inspect({ kind: "explain", id: "merchant", key: m.key })}
                      className="flex w-full items-baseline gap-3 border-b border-rule py-1.5 text-left last:border-b-0 hover:bg-paper-2"
                    >
                      <span className="min-w-0 flex-1 truncate text-sm text-ink">{m.label}</span>
                      <span className="text-xs text-ink-3">{`${m.count}×`}</span>
                      {m.baseline !== null && m.baseline > 0 && <Variance now={m.amount} usual={m.baseline} />}
                      <Money value={m.amount} className="num w-20 text-right text-sm" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </Section>
  );
}

function CategoryBar({ c, scale, onOpen }: { c: CategorySpend; scale: number; onOpen: () => void }) {
  const { prefs } = usePrefs();
  const ratio = c.budget ? c.amount / c.budget : null;
  const fill = ratio !== null && ratio > 1 ? "bg-red" : ratio !== null && ratio * 100 >= prefs.budgetAlertAt ? "bg-amber" : "bg-[var(--c-neutral)]";
  return (
    <li>
      <button type="button" onClick={onOpen} className="group block w-full py-1.5 text-left">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm text-ink group-hover:text-pen">{c.name}</span>
          {c.baseline !== null && c.baseline > 0 && <Variance now={c.amount} usual={c.baseline} />}
          <Money value={c.amount} className="num w-[4.75rem] text-right text-sm text-ink" />
        </span>
        <span className="relative mt-1 block h-2 rounded-[2px] bg-[var(--c-track)]">
          <span className={cx("absolute inset-y-0 left-0 rounded-r-[3px]", fill)} style={{ width: `${(c.amount / scale) * 100}%` }} />
          {c.baseline !== null && c.baseline > 0 && (
            <span className="absolute -inset-y-1 w-[2px] rounded-full bg-ink ring-1 ring-paper" style={{ left: `calc(${(c.baseline / scale) * 100}% - 1px)` }} aria-hidden />
          )}
        </span>
      </button>
      {c.budget ? (
        <span className="sr-only">{`Budget ${Math.round((c.amount / c.budget) * 100)}% used`}</span>
      ) : null}
    </li>
  );
}

/** Change against usual, as a signed percentage: up is more spending. */
function Variance({ now, usual }: { now: number; usual: number }) {
  const pct = ((now - usual) / usual) * 100;
  if (Math.abs(pct) < 5) return <span className="num w-12 text-right text-xs text-ink-3">≈</span>;
  return (
    <span className={cx("num w-12 text-right text-xs", pct > 0 ? "text-ink-2" : "text-ink-3")}>
      {pct > 0 ? "+" : "−"}
      {Math.abs(pct) >= 999 ? "999+" : Math.round(Math.abs(pct))}%
    </span>
  );
}

function SplitBar({ parts }: { parts: { key: string; label: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0) || 1;
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div>
      <div className="flex h-2.5 gap-[2px] overflow-hidden rounded-[2px]" role="img" aria-label={shown.map((p) => `${p.label} ${Math.round((p.value / total) * 100)}%`).join(", ")}>
        {shown.map((p) => (
          <span key={p.key} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />
        ))}
      </div>
      <ul className="mt-2 grid grid-cols-3 gap-2">
        {parts.map((p) => (
          <li key={p.key} className="min-w-0">
            <span className="flex items-center gap-1.5 text-xs text-ink-3">
              <span className="size-2.5 shrink-0 rounded-[2px]" style={{ background: p.color }} aria-hidden />
              <span className="truncate">{p.label}</span>
            </span>
            <Money value={p.value} compact className="num text-sm text-ink" />
          </li>
        ))}
      </ul>
    </div>
  );
}
