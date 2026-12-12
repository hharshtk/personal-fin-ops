"use client";

import type { ReactNode } from "react";
import { formatMoney } from "@myfinancespace/core/format";
import { usePrefs } from "@/components/workspace/state";
import { cx } from "@/components/ui/cx";

export interface WaterfallStep {
  key: string;
  label: ReactNode;
  amount: number;
  /** "neutral": a residual or a figure that is neither a gain nor a loss. */
  tone?: "gain" | "neutral";
  hint?: string;
}

/**
 * How a change breaks down: each step floats from where the last one ended,
 * and the total bar shows where they land. Gains are green and losses red
 * (Article 10); a residual stays neutral. Every value is printed, so the
 * chart is its own table.
 */
export function Waterfall({ steps, total, className }: { steps: WaterfallStep[]; total: { label: ReactNode; amount: number }; className?: string }) {
  const { prefs } = usePrefs();
  const fmt = (v: number) => formatMoney(v, { system: prefs.numberSystem, compact: true, sign: "always" });
  const spans = steps.map((s, i) => {
    const from = steps.slice(0, i).reduce((sum, x) => sum + x.amount, 0);
    return { s, from, to: from + s.amount };
  });
  const edges = [0, ...spans.map((x) => x.to), total.amount];
  const lo = Math.min(...edges);
  const hi = Math.max(...edges);
  const range = hi - lo || 1;
  const pos = (v: number) => ((v - lo) / range) * 100;
  const zero = pos(0);

  return (
    <ul className={className}>
      {spans.map(({ s, from, to }) => (
        <Row
          key={s.key}
          pos={pos}
          zero={zero}
          fmt={fmt}
          label={s.label}
          from={from}
          to={to}
          value={s.amount}
          hint={s.hint}
          cls={s.tone === "neutral" ? "bg-[var(--c-neutral)]" : s.amount >= 0 ? "bg-green" : "bg-red"}
        />
      ))}
      <Row pos={pos} zero={zero} fmt={fmt} label={total.label} from={0} to={total.amount} value={total.amount} cls="bg-ink-2" strong />
    </ul>
  );
}

function Row({
  label,
  from,
  to,
  cls,
  value,
  hint,
  strong,
  pos,
  zero,
  fmt,
}: {
  label: ReactNode;
  from: number;
  to: number;
  cls: string;
  value: number;
  hint?: string;
  strong?: boolean;
  pos: (v: number) => number;
  zero: number;
  fmt: (v: number) => string;
}) {
  return (
    <li className={cx("grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)_4.75rem] items-center gap-3 py-1", strong && "border-t border-rule pt-1.5")} title={hint}>
      <span className={cx("text-sm leading-tight", strong ? "font-semibold text-ink" : "text-ink-2")}>{label}</span>
      <span className="relative h-3">
        <span className="absolute inset-y-[-3px] w-px bg-rule-2" style={{ left: `${zero}%` }} aria-hidden />
        <span
          className={cx("absolute inset-y-0 rounded-[2px]", cls)}
          style={{ left: `${pos(Math.min(from, to))}%`, width: `max(2px, ${Math.abs(pos(to) - pos(from))}%)` }}
          aria-hidden
        />
      </span>
      <span className={cx("num text-right text-sm", strong ? "font-semibold text-ink" : "text-ink")}>{fmt(value)}</span>
    </li>
  );
}
