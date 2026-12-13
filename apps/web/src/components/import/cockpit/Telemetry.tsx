"use client";

import { cx } from "@/components/ui/cx";
import { AnimatedNumber, formatElapsed, useProcess, useTick } from "./hooks";
import type { ClockView } from "./process";

/** Rows settled a second over the last few seconds of work: measured from the board, never estimated. */
function speedOf(clock: ClockView, now: number): number | null {
  const { samples, runningSince } = clock;
  if (runningSince === undefined || samples.length < 2) return null;
  const last = samples.at(-1)!;
  const baseline = samples.findLast((s) => s.t <= now - 10_000) ?? samples[0];
  const seconds = (now - baseline.t) / 1000;
  return seconds > 0.75 ? Math.max(0, last.settled - baseline.settled) / seconds : null;
}

/**
 * The import in figures, live: every number is a count of the board's rows
 * (`importBoard`), the clock is the time the importer has worked, and the
 * speed is rows settled a second, measured. The bar splits every row of the
 * statement by where it stands.
 */
export function Telemetry() {
  const counts = useProcess((s) => s.board.counts);
  const clock = useProcess((s) => s.clock);
  const running = clock.runningSince !== undefined;
  const now = useTick(running, 1000);
  const elapsed = clock.workedMs + (running ? now - clock.runningSince! : 0);
  const speed = speedOf(clock, now);
  const total = counts.total || 1;
  const processing = counts.queued + counts.deciding;
  const remaining = counts.waiting + processing;
  const completed = counts.classified + counts.duplicates + counts.excluded;
  const progress = counts.total ? counts.settled / counts.total : 0;

  const metrics: { label: string; value: React.ReactNode; tone?: string; hint: string }[] = [
    { label: "Detected", value: <AnimatedNumber value={counts.total} />, hint: "Transactions read from the statement" },
    { label: "Processed", value: <AnimatedNumber value={counts.settled} />, hint: "Rows with their outcome: classified, duplicate, left out or unreadable" },
    { label: "Classified", value: <AnimatedNumber value={counts.classified} />, hint: "Rows with an account and a category, ready to import" },
    { label: "Duplicates", value: <AnimatedNumber value={counts.duplicates} />, hint: "Already in your ledger, so left out" },
    { label: "Awaiting you", value: <AnimatedNumber value={counts.asked} />, tone: counts.asked ? "text-amber" : undefined, hint: "Rows the open questions are about" },
    { label: "Remaining", value: <AnimatedNumber value={remaining} />, hint: "Rows the importer hasn’t settled yet" },
    {
      label: "Speed",
      value: speed === null ? <span className="text-ink-3">—</span> : <AnimatedNumber value={speed} duration={300} format={(n) => `${n >= 10 ? Math.round(n) : n.toFixed(1)}/s`} />,
      hint: "Rows settled a second, over the last ten seconds of work",
    },
    { label: "Progress", value: <AnimatedNumber value={progress * 100} format={(n) => `${Math.floor(n)}%`} />, hint: "Share of the statement with its outcome" },
    { label: "Elapsed", value: <span className="num">{formatElapsed(elapsed)}</span>, hint: "Time the importer has spent working" },
  ];

  const segments = [
    { key: "completed", label: "Completed", value: completed, color: "var(--c1)" },
    { key: "processing", label: "In the engine", value: processing, color: "var(--c3)" },
    { key: "asked", label: "Needs your input", value: counts.asked, color: "var(--amber)" },
    { key: "failed", label: "Can’t read", value: counts.failed, color: "var(--red)" },
    { key: "remaining", label: "Remaining", value: counts.waiting, color: "var(--c-track)" },
  ];
  let start = 0;

  return (
    <section aria-label="Import telemetry" className="border-y border-rule">
      <dl className="grid grid-cols-3 gap-px bg-rule sm:grid-cols-5 lg:grid-cols-9 [&>div]:bg-paper">
        {metrics.map((m) => (
          <div key={m.label} className="min-w-0 px-3 py-2 md:px-4" title={m.hint}>
            <dt className="label truncate">{m.label}</dt>
            <dd className={cx("figure mt-0.5 text-lg text-ink tabular-nums md:text-xl", m.tone)}>{m.value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-1.5 border-t border-rule px-3 py-2 md:flex-row md:items-center md:gap-4 md:px-4">
        <div
          className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-c-track"
          role="progressbar"
          aria-label="Rows with their outcome"
          aria-valuemin={0}
          aria-valuemax={counts.total}
          aria-valuenow={counts.settled}
        >
          {segments.slice(0, -1).map((s) => {
            const from = start;
            start += s.value / total;
            return (
              <span
                key={s.key}
                className="seg-fill absolute inset-y-0 left-0 w-full origin-left"
                style={{ background: s.color, transform: `translateX(${from * 100}%) scaleX(${s.value / total})` }}
                aria-hidden
              />
            );
          })}
        </div>
        <ul className="flex shrink-0 flex-wrap gap-x-3 gap-y-0.5 text-2xs text-ink-3">
          {segments.map((s) => (
            <li key={s.key} className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-[2px]" style={{ background: s.color }} aria-hidden />
              {s.label} <span className="num text-ink-2">{s.value.toLocaleString("en-IN")}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
