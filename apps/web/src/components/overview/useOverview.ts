"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { buildOverview, isOverviewPeriod, type Overview, type OverviewPeriodId } from "@myfinancespace/core/overview";
import type { DrillTarget, InsightStates } from "@myfinancespace/core/insights";
import type { Workspace } from "@myfinancespace/core/workspace";
import { useAccount, useWorkspace } from "@/components/workspace/data";
import { addRecord, useLedger, usePrefs, useUI, type InspectTarget } from "@/components/workspace/state";
import { useInsightStates } from "./insight-state";

/**
 * One overview per workspace, period, preferences and insight states. The
 * screen, the top bar's attention menu and the explain panels all read it,
 * so it is worked out once per change to the records.
 */
const cache = new WeakMap<Workspace, Map<string, Overview>>();

function cached(ws: Workspace, key: string, make: () => Overview): Overview {
  let byKey = cache.get(ws);
  if (!byKey) cache.set(ws, (byKey = new Map()));
  let ov = byKey.get(key);
  if (!ov) {
    if (byKey.size > 8) byKey.clear();
    ov = make();
    byKey.set(key, ov);
  }
  return ov;
}

/** The period in the address (`/?period=90d`), on the overview only. */
export function useOverviewPeriod(): OverviewPeriodId | undefined {
  const params = useSearchParams();
  const pathname = usePathname();
  const raw = pathname === "/" ? params.get("period") : null;
  return isOverviewPeriod(raw) ? raw : undefined;
}

export function useOverview(): Overview {
  const ws = useWorkspace();
  const { profile } = useAccount();
  const { txns, paidOccurrences } = useLedger();
  const { prefs } = usePrefs();
  const period = useOverviewPeriod();
  const { states } = useInsightStates(profile.id, ws.today);
  const { numberSystem, fyStartMonth, billReminderDays, budgetAlertAt } = prefs;
  return useMemo(() => {
    const key = JSON.stringify([period ?? "", numberSystem, fyStartMonth, billReminderDays, budgetAlertAt, states]);
    return cached(ws, key, () =>
      buildOverview(ws, {
        txns,
        paid: paidOccurrences,
        period,
        prefs: { numberSystem, fyStartMonth, billReminderDays, budgetAlertAt },
        insightStates: states as InsightStates,
      }),
    );
  }, [ws, txns, paidOccurrences, period, numberSystem, fyStartMonth, billReminderDays, budgetAlertAt, states]);
}

/** Follows a drill-down from the core: the inspector, an explanation, a filtered list or a page. */
export function useDrill() {
  const { inspect } = useUI();
  const router = useRouter();
  return useCallback(
    (target: DrillTarget, opts?: { push?: boolean }) => {
      switch (target.kind) {
        case "inspect":
          inspect(target.ref, opts);
          break;
        case "explain":
          inspect({ kind: "explain", id: target.topic, key: target.key }, opts);
          break;
        case "transactions": {
          const q = new URLSearchParams();
          for (const [k, v] of Object.entries(target.filter)) if (v) q.set(k, v);
          router.push(`/transactions?${q.toString()}`);
          break;
        }
        case "page":
          router.push(target.href);
          break;
        case "new-transaction":
          inspect({ kind: "new-transaction", id: "new" });
          break;
        case "add-record":
          inspect(addRecord(target.collection, target.preset) as InspectTarget);
          break;
      }
    },
    [inspect, router],
  );
}

/** The address of a drill-down that is a page, for a real link. */
export function drillHref(target: DrillTarget): string | undefined {
  if (target.kind === "page") return target.href;
  if (target.kind === "transactions") {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(target.filter)) if (v) q.set(k, v);
    return `/transactions?${q.toString()}`;
  }
  return undefined;
}
