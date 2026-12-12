"use client";

import { useId } from "react";
import type { SpendingView } from "@myfinancespace/core/spending";
import { formatMoney, formatMonth, formatTick } from "@myfinancespace/core/format";
import { usePrefs } from "@/components/workspace/state";
import { cx } from "@/components/ui/cx";
import { Legend } from "@/components/ui/primitives";
import { niceTicks } from "./scale";
import { tipLeft, useScrub } from "./scrub";

/**
 * Spending through the month, added up day by day, against the usual curve
 * for the same days of recent months and the month's budget. Where the line
 * sits above the usual curve, this month is running ahead.
 */
export function PaceChart({
  curve,
  usualLabel,
  height = 150,
  className,
}: {
  curve: NonNullable<SpendingView["curve"]>;
  usualLabel: string;
  height?: number;
  className?: string;
}) {
  const { prefs } = usePrefs();
  const sys = prefs.numberSystem;
  const full = (v: number) => formatMoney(v, { system: sys });
  const id = useId();
  const n = curve.actual.length;
  const { index, props } = useScrub(n);
  if (n < 2) return null;

  const actual = curve.actual;
  const lastIdx = actual.reduce<number>((last, v, i) => (v !== null ? i : last), -1);
  const values = [...actual.filter((v): v is number => v !== null), ...(curve.typical ?? []), ...(curve.budget ? [curve.budget] : [])];
  const ticks = niceTicks(0, Math.max(1, ...values), 3);
  const yMax = ticks[ticks.length - 1];
  const x = (i: number) => (i / (n - 1)) * 100;
  const y = (v: number) => 100 - (v / yMax) * 100;
  const actualLine = actual
    .slice(0, lastIdx + 1)
    .map((v, i) => `${x(i)},${y(v ?? 0)}`)
    .join(" ");
  const typicalLine = curve.typical?.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  const active = index;
  const month = formatMonth(curve.month, "MMM");

  return (
    <div className={cx("select-none", className)}>
      <Legend
        className="mb-2"
        items={[
          { label: `${formatMonth(curve.month, "MMMM")}`, color: "var(--ink)", shape: "line" },
          ...(curve.typical ? [{ label: usualLabel, color: "var(--c-neutral)", shape: "line" as const }] : []),
          ...(curve.budget ? [{ label: "Budget", color: "var(--ink-3)", shape: "line" as const }] : []),
        ]}
      />
      <div className="relative" style={{ paddingLeft: 44 }}>
        {ticks.map((t) => (
          <div key={t} className="pointer-events-none absolute right-0 left-0 flex items-center" style={{ top: `${(y(t) / 100) * height}px` }}>
            <span className="num w-[40px] -translate-y-1/2 pr-1.5 text-right text-[11px] text-ink-3">{formatTick(t, sys)}</span>
            <span className="h-px flex-1 -translate-y-1/2 bg-rule" />
          </div>
        ))}
        <div
          className="relative outline-none focus-visible:ring-2 focus-visible:ring-pen focus-visible:ring-offset-2"
          style={{ height }}
          role="img"
          aria-label={`Spending added up through ${formatMonth(curve.month, "MMMM")}${lastIdx >= 0 ? `: ${full(actual[lastIdx] ?? 0)} by the ${lastIdx + 1}` : ""}${
            curve.typical && lastIdx >= 0 ? `, against ${full(curve.typical[lastIdx])} usually` : ""
          }${curve.budget ? `; budget ${full(curve.budget)}` : ""}. Use the arrow keys to read each day.`}
          aria-describedby={`${id}-live`}
          {...props}
        >
          <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            {curve.budget ? (
              <line x1={0} x2={100} y1={y(curve.budget)} y2={y(curve.budget)} stroke="var(--ink-3)" strokeWidth={1.5} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
            ) : null}
            {typicalLine && <polyline points={typicalLine} fill="none" stroke="var(--c-neutral)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
            {lastIdx > 0 && <polyline points={actualLine} fill="none" stroke="var(--ink)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />}
          </svg>
          {curve.budget ? (
            <span className="pointer-events-none absolute right-0 -translate-y-full pb-0.5 text-[11px] text-ink-3" style={{ top: `${y(curve.budget)}%` }}>
              Budget {formatMoney(curve.budget, { system: sys, compact: true })}
            </span>
          ) : null}
          {lastIdx >= 0 && (
            <span
              className="pointer-events-none absolute size-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink ring-2 ring-paper"
              style={{ left: `${x(lastIdx)}%`, top: `${y(actual[lastIdx] ?? 0)}%` }}
              aria-hidden
            />
          )}
          <div className="pointer-events-none absolute inset-y-0 w-px bg-ink-3" style={{ left: `${x(active ?? 0)}%`, opacity: active === null ? 0 : 0.7 }} />
          {active !== null && (
            <div
              className="pointer-events-none absolute -top-2 z-10 min-w-[150px] -translate-x-1/2 -translate-y-full rounded-[3px] border border-rule-2 bg-paper px-2.5 py-1.5 shadow-[var(--shadow-pop)]"
              style={{ left: `${tipLeft(x(active))}%` }}
            >
              <div className="text-xs text-ink-3">{`By ${active + 1} ${month}`}</div>
              {actual[active] !== null && <div className="num text-sm font-semibold text-ink">{full(actual[active] ?? 0)}</div>}
              {curve.typical && (
                <div className="num flex justify-between gap-3 text-xs text-ink-2">
                  <span>Usually</span>
                  <span>{full(curve.typical[active])}</span>
                </div>
              )}
            </div>
          )}
          <span id={`${id}-live`} className="sr-only" aria-live="polite">
            {active !== null
              ? `By the ${active + 1}: ${actual[active] !== null ? full(actual[active] ?? 0) : "no records yet"}${curve.typical ? `, usually ${full(curve.typical[active])}` : ""}.`
              : ""}
          </span>
        </div>
        <div className="relative mt-1.5 h-4" aria-hidden>
          {[0, 9, 19, n - 1].map((i) => (
            <span key={i} className={cx("absolute text-[11px] whitespace-nowrap text-ink-3", i === 0 ? "" : i === n - 1 ? "-translate-x-full" : "-translate-x-1/2")} style={{ left: `${x(i)}%` }}>
              {`${i + 1} ${month}`}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
