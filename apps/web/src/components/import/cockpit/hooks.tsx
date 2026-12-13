"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { formatMoney } from "@myfinancespace/core/format";
import { usePrefs } from "@/components/workspace/state";
import type { ImportMotion, MotionSnapshot } from "./motion";
import type { ImportProcess, ProcessSnapshot } from "./process";

/**
 * How the cockpit's components read the two stores: each subscribes to the
 * one slice it shows, so a change elsewhere doesn't re-render it. Selectors
 * must return a slice of the snapshot as it is (never a new object).
 */

const ProcessContext = createContext<ImportProcess | null>(null);
const MotionContext = createContext<ImportMotion | null>(null);

export function CockpitProvider({ process, motion, children }: { process: ImportProcess; motion: ImportMotion; children: ReactNode }) {
  return (
    <ProcessContext value={process}>
      <MotionContext value={motion}>{children}</MotionContext>
    </ProcessContext>
  );
}

export function useProcessStore(): ImportProcess {
  const store = useContext(ProcessContext);
  if (!store) throw new Error("useProcess needs a CockpitProvider.");
  return store;
}

export function useProcess<T>(select: (s: ProcessSnapshot) => T): T {
  const store = useProcessStore();
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.getSnapshot()),
    () => select(store.getSnapshot()),
  );
}

export function useMotion<T>(select: (s: MotionSnapshot) => T): T {
  const store = useContext(MotionContext);
  if (!store) throw new Error("useMotion needs a CockpitProvider.");
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.getSnapshot()),
    () => select(store.getSnapshot()),
  );
}

/** Rupees as the user's preferences write them; `compact` for tiles and tokens. */
export function useMoneyFormat(compact = false): (value: number) => string {
  const { prefs } = usePrefs();
  return useCallback((value: number) => formatMoney(value, { system: prefs.numberSystem, compact: compact && Math.abs(value) >= 1e5, decimals: 0 }), [prefs.numberSystem, compact]);
}

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A number that eases to each new value instead of jumping, written straight
 * into the DOM, so a counter ticking up re-renders nothing. `delay` holds a
 * change back a moment, counted from when it first came, so a stream of
 * changes can't hold the number back for good. Tabular figures keep its width
 * steady.
 */
export function AnimatedNumber({
  value,
  format = (n: number) => Math.round(n).toLocaleString("en-IN"),
  delay = 0,
  duration = 520,
  className,
}: {
  value: number;
  format?: (n: number) => string;
  delay?: number;
  duration?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  /** When the change it is moving towards first came (`performance.now()`), until it gets there. */
  const since = useRef<number | null>(null);
  const formatRef = useRef(format);
  // The first text only: after that the effect writes it, so React never fights the tween.
  const [initial] = useState(() => format(value));

  useEffect(() => {
    formatRef.current = format;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = shown.current;
    if (from === value) {
      since.current = null;
      el.textContent = formatRef.current(value);
      return;
    }
    if (reduced() || duration <= 0) {
      since.current = null;
      shown.current = value;
      el.textContent = formatRef.current(value);
      return;
    }
    const now = performance.now();
    since.current ??= now;
    let frame = 0;
    let start = 0;
    const timer = window.setTimeout(() => {
      const step = (t: number) => {
        start ||= t;
        const k = Math.min(1, (t - start) / duration);
        const eased = 1 - (1 - k) ** 3;
        const now = from + (value - from) * eased;
        shown.current = now;
        el.textContent = formatRef.current(k < 1 ? now : value);
        if (k < 1) frame = requestAnimationFrame(step);
        else {
          shown.current = value;
          since.current = null;
        }
      };
      frame = requestAnimationFrame(step);
    }, Math.max(0, delay - (now - since.current)));
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [value, delay, duration]);

  return (
    <span ref={ref} className={className}>
      {initial}
    </span>
  );
}

/** Ticks every `ms` while `on`, for clocks. */
export function useTick(on: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(timer);
  }, [on, ms]);
  return now;
}

export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h) return `${h}:${String(m % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}
