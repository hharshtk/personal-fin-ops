"use client";

import { cx } from "@/components/ui/cx";

/**
 * A small trend beside a figure: one quiet line, the latest point marked.
 * The explain panel behind the figure lists every value it draws.
 */
export function Sparkline({ values, label, className, height = 26 }: { values: number[]; label: string; className?: string; height?: number }) {
  if (values.length < 2) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const n = values.length;
  const x = (i: number) => (i / (n - 1)) * 100;
  const y = (v: number) => 92 - ((v - lo) / span) * 84;
  const last = values[n - 1];
  return (
    <div className={cx("relative", className)} style={{ height }} role="img" aria-label={label}>
      <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <polyline
          points={values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
          fill="none"
          stroke="var(--c-neutral)"
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
      <span className="absolute size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink ring-2 ring-paper" style={{ left: "100%", top: `${y(last)}%` }} aria-hidden />
    </div>
  );
}
