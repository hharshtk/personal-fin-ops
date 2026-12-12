"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";

/**
 * Reading a chart point by point: the pointer, a tap or the arrow keys pick
 * the nearest x. Nothing is hover-only (Article 9): a tap shows the same
 * reading, and Escape or leaving clears it.
 */
export function useScrub(n: number) {
  const [index, setIndex] = useState<number | null>(null);
  const pick = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (n - 1));
    setIndex(Math.max(0, Math.min(n - 1, i)));
  };
  return {
    index,
    props: {
      tabIndex: 0,
      onPointerMove: pick,
      onPointerDown: pick,
      onPointerLeave: (e: PointerEvent<HTMLElement>) => e.pointerType === "mouse" && setIndex(null),
      onBlur: () => setIndex(null),
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        if (e.key === "ArrowLeft") setIndex((h) => Math.max(0, (h ?? n) - 1));
        else if (e.key === "ArrowRight") setIndex((h) => Math.min(n - 1, (h ?? -1) + 1));
        else if (e.key === "Home") setIndex(0);
        else if (e.key === "End") setIndex(n - 1);
        else if (e.key === "Escape") setIndex(null);
        else return;
        e.preventDefault();
      },
    },
  };
}

/** Keeps a tooltip inside its chart: a left position in percent. */
export const tipLeft = (pct: number) => Math.min(Math.max(pct, 14), 86);
