"use client";

import { useCallback, useSyncExternalStore } from "react";
import { pruneInsightStates, type InsightState, type InsightStates } from "@myfinancespace/core/insights";
import type { ISODate } from "@myfinancespace/core/types";

/**
 * What the user did with each insight (dismissed, acknowledged, snoozed),
 * kept on this device for now: insight ids and dates only, no amounts or
 * names. It belongs on the account so a snooze holds on every device; see
 * CONSTITUTION.md, gap G18.
 */
const EMPTY: InsightStates = {};
const keyFor = (profileId: string) => `mfs.insights.${profileId}`;
const listeners = new Set<() => void>();
let cached: { key: string; raw: string | null; value: InsightStates } | null = null;

function read(key: string): InsightStates {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    /* storage unavailable: nothing remembered */
  }
  if (cached && cached.key === key && cached.raw === raw) return cached.value;
  let value = EMPTY;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") value = parsed as InsightStates;
  } catch {
    /* unreadable: start again */
  }
  cached = { key, raw, value };
  return value;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key?.startsWith("mfs.insights.")) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

/** Forgets what was done with the findings on this device, as when the account starts over. */
export function forgetInsightStates(profileId: string) {
  try {
    localStorage.removeItem(keyFor(profileId));
  } catch {
    /* storage unavailable: nothing was remembered */
  }
  cached = null;
  for (const l of listeners) l();
}

export function useInsightStates(profileId: string, today: ISODate) {
  const key = keyFor(profileId);
  const states = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => EMPTY,
  );
  const set = useCallback(
    (id: string, state: InsightState | null) => {
      const next = { ...pruneInsightStates(read(key), today) };
      if (state) next[id] = state;
      else delete next[id];
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* storage unavailable: lasts for this page only */
        cached = { key, raw: JSON.stringify(next), value: next };
      }
      for (const l of listeners) l();
    },
    [key, today],
  );
  return { states, set };
}
