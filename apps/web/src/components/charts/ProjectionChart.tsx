"use client";

import { useId } from "react";
import type { CashEvent, Projection } from "@myfinancespace/core/outlook";
import { formatDate, formatMoney, formatTick } from "@myfinancespace/core/format";
import { usePrefs } from "@/components/workspace/state";
import { cx } from "@/components/ui/cx";
import { Legend } from "@/components/ui/primitives";
import { niceTicks } from "./scale";
import { tipLeft, useScrub } from "./scrub";

const day = (iso: string) => formatDate(iso, "d MMM").replace(/^0/, "");

/**
 * Spendable cash over the next weeks. The line is the expected path (bills,
 * usual income and usual spending); the band runs from a cautious pace of
 * spending to an easy one; the dashed line counts only bills and income
 * already known. Ticks under the plot mark bills (red) and income (green).
 * Zero is always on the scale, so the headroom reads true.
 */
export function ProjectionChart({ projection, height = 168, className }: { projection: Projection; height?: number; className?: string }) {
  const { prefs } = usePrefs();
  const sys = prefs.numberSystem;
  const full = (v: number) => formatMoney(v, { system: sys });
  const pts = projection.points;
  const n = pts.length;
  const id = useId();
  const { index, props } = useScrub(n);
  if (n < 2) return null;

  const values = pts.flatMap((p) => [p.low, p.high, p.committed, p.expected]);
  const ticks = niceTicks(Math.min(0, ...values), Math.max(1, ...values), 4);
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];
  const x = (i: number) => (i / (n - 1)) * 100;
  const y = (v: number) => 100 - ((v - yMin) / (yMax - yMin)) * 100;
  const line = (key: "expected" | "committed") => pts.map((p, i) => `${x(i)},${y(p[key])}`).join(" ");
  const band = `M${pts.map((p, i) => `${x(i)},${y(p.high)}`).join(" L")} L${pts
    .map((p, i) => `${x(i)},${y(p.low)}`)
    .reverse()
    .join(" L")} Z`;

  const at = new Map(pts.map((p, i) => [p.date, i]));
  const byDay = new Map<number, CashEvent[]>();
  for (const e of projection.events) {
    const i = at.get(e.date < pts[0].date ? pts[0].date : e.date);
    if (i === undefined) continue;
    byDay.set(i, [...(byDay.get(i) ?? []), e]);
  }
  const monthEnd = at.get(projection.monthEnd);
  const short = projection.shortfall ? at.get(projection.shortfall.date) : undefined;
  const xLabels = [0, ...pts.map((_, i) => i).filter((i) => i > 3 && i < n - 4 && i % 7 === 0), n - 1];
  const active = index;
  const p = active !== null ? pts[active] : null;
  const axisW = 44;

  return (
    <div className={cx("select-none", className)}>
      <Legend
        className="mb-2"
        items={[
          { label: "Expected", color: "var(--ink)", shape: "line" },
          { label: "Bills and income only", color: "var(--ink-3)", shape: "line" },
          { label: "Cautious to easy spending", color: "var(--c-track)" },
        ]}
      />
      <div className="relative" style={{ paddingLeft: axisW }}>
        {ticks.map((t) => (
          <div key={t} className="pointer-events-none absolute right-0 left-0 flex items-center" style={{ top: `${(y(t) / 100) * height}px` }}>
            <span className="num w-[40px] -translate-y-1/2 pr-1.5 text-right text-[11px] text-ink-3">{formatTick(t, sys)}</span>
            <span className={cx("h-px flex-1 -translate-y-1/2", t === 0 && yMin < 0 ? "bg-red/60" : "bg-rule")} />
          </div>
        ))}
        <div
          className="relative outline-none focus-visible:ring-2 focus-visible:ring-pen focus-visible:ring-offset-2"
          style={{ height }}
          role="img"
          aria-label={`Spendable cash, ${day(pts[0].date)} to ${day(pts[n - 1].date)}: ${full(pts[0].expected)} today, about ${full(projection.atMonthEnd.expected)} at month end and ${full(
            projection.atEnd.expected,
          )} on ${day(projection.to)}. Use the arrow keys to read each day.`}
          aria-describedby={`${id}-live`}
          {...props}
        >
          <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            <path d={band} fill="var(--ink)" opacity={0.07} />
            <polyline points={line("committed")} fill="none" stroke="var(--ink-3)" strokeWidth={1.5} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            <polyline points={line("expected")} fill="none" stroke="var(--ink)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
          </svg>
          {monthEnd !== undefined && monthEnd > 0 && monthEnd < n - 1 && (
            <div className="pointer-events-none absolute inset-y-0 w-px bg-rule-2" style={{ left: `${x(monthEnd)}%` }}>
              <span className="absolute -top-0.5 left-1 text-[11px] whitespace-nowrap text-ink-3">Month end</span>
            </div>
          )}
          {short !== undefined && (
            <span
              className="pointer-events-none absolute size-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-red ring-2 ring-paper"
              style={{ left: `${x(short)}%`, top: `${y(pts[short].low)}%` }}
              aria-hidden
            />
          )}
          <div className="pointer-events-none absolute inset-y-0 w-px bg-ink-3" style={{ left: `${x(active ?? 0)}%`, opacity: active === null ? 0 : 0.7 }} />
          <span
            className="pointer-events-none absolute size-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink ring-2 ring-paper"
            style={{ left: `${x(active ?? 0)}%`, top: `${y((p ?? pts[0]).expected)}%` }}
            aria-hidden
          />
          {p && active !== null && (
            <div
              className="pointer-events-none absolute -top-2 z-10 min-w-[180px] -translate-x-1/2 -translate-y-full rounded-[3px] border border-rule-2 bg-paper px-2.5 py-1.5 shadow-[var(--shadow-pop)]"
              style={{ left: `${tipLeft(x(active))}%` }}
            >
              <div className="text-xs text-ink-3">{formatDate(p.date, "EEE, d MMM")}</div>
              <div className="num text-sm font-semibold text-ink">{full(p.expected)}</div>
              <div className="num text-xs text-ink-2">
                {formatMoney(p.low, { system: sys, compact: true })} to {formatMoney(p.high, { system: sys, compact: true })}
              </div>
              {(byDay.get(active) ?? []).slice(0, 4).map((e, k) => (
                <div key={k} className="mt-0.5 flex justify-between gap-3 text-xs">
                  <span className="truncate text-ink-2">{e.label}</span>
                  <span className={cx("num", e.amount > 0 ? "text-green" : "text-ink")}>{formatMoney(e.amount, { system: sys, compact: true, sign: "always" })}</span>
                </div>
              ))}
            </div>
          )}
          <span id={`${id}-live`} className="sr-only" aria-live="polite">
            {p ? `${day(p.date)}: expected ${full(p.expected)}, ${full(p.low)} to ${full(p.high)}.` : ""}
          </span>
        </div>
        {/* Bills and income, as ticks under the plot */}
        <div className="relative mt-1 h-2" aria-hidden>
          {[...byDay.entries()].map(([i, evs]) => {
            const out = evs.some((e) => e.amount < 0);
            const inn = evs.some((e) => e.amount > 0);
            return (
              <span key={i} className="absolute top-0 flex -translate-x-1/2 gap-px" style={{ left: `${x(i)}%` }}>
                {out && <span className="h-2 w-[2px] rounded-full bg-red" />}
                {inn && <span className="h-2 w-[2px] rounded-full bg-green" />}
              </span>
            );
          })}
        </div>
        <div className="relative mt-1 h-4" aria-hidden>
          {xLabels.map((i) => (
            <span
              key={i}
              className={cx("absolute text-[11px] whitespace-nowrap text-ink-3", i === 0 ? "" : i === n - 1 ? "-translate-x-full" : "-translate-x-1/2")}
              style={{ left: `${x(i)}%` }}
            >
              {i === 0 ? "Today" : day(pts[i].date)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
