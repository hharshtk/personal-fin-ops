"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import type { Insight, InsightState } from "@myfinancespace/core/insights";
import { SNOOZE_DAYS } from "@myfinancespace/core/insights";
import type { Overview } from "@myfinancespace/core/overview";
import { addDays, formatDate } from "@myfinancespace/core/format";
import { Section, SeverityIcon } from "@/components/ui/primitives";
import { cx } from "@/components/ui/cx";
import { useAccount, useWorkspace } from "@/components/workspace/data";
import { useUI } from "@/components/workspace/state";
import { useInsightStates } from "./insight-state";
import { useDrill } from "./useOverview";

const day = (iso: string) => formatDate(iso, "d MMM").replace(/^0/, "");

/** When it matters, in words: "Overdue 2 days", "Due in 6 days", "Today". */
export function whenText(i: Insight): string | undefined {
  if (i.days === undefined || !i.date) return undefined;
  if (i.days < 0) return `${-i.days} day${i.days === -1 ? "" : "s"} ago`;
  if (i.days === 0) return "Today";
  if (i.days === 1) return "Tomorrow";
  if (i.days <= 31) return `In ${i.days} days`;
  return day(i.date);
}

/** Sets an insight's state, with Undo in the toast. */
export function useInsightActions() {
  const ws = useWorkspace();
  const { profile } = useAccount();
  const { set } = useInsightStates(profile.id, ws.today);
  const { toast } = useUI();
  return (i: Insight, state: InsightState["state"] | null, days?: number) => {
    if (!state) return set(i.id, null);
    const next: InsightState = { state, at: ws.today, ...(state === "snoozed" && days ? { until: addDays(ws.today, days) } : {}) };
    set(i.id, next);
    const message = state === "snoozed" ? `Snoozed until ${day(addDays(ws.today, days ?? 1))}` : state === "dismissed" ? "Dismissed" : "Marked as seen";
    toast({ message, action: { label: "Undo", run: () => set(i.id, null) } });
  };
}

/**
 * What needs you, as a dense list beside the briefing: one row per finding,
 * worst first. A row opens the finding in the side panel, with its evidence
 * and actions; the menu marks it seen, snoozes or dismisses it.
 */
export function AttentionCenter({ ov, limit = 6, className }: { ov: Overview; limit?: number; className?: string }) {
  const [all, setAll] = useState(false);
  const [view, setView] = useState<"open" | "seen" | "hidden">("open");
  const { active, acknowledged, hidden } = ov.insights;
  const visibleIds = new Set([...active, ...acknowledged].map((i) => i.id));
  const hiddenList = ov.insights.all.filter((i) => !visibleIds.has(i.id));
  const list = view === "open" ? active : view === "seen" ? acknowledged : hiddenList;
  const shown = view === "open" && !all ? list.slice(0, limit) : list;
  const critical = active.filter((i) => i.severity === "critical").length;

  return (
    <Section
      id="attention"
      className={className}
      title="Needs attention"
      meta={active.length ? `${active.length} open${critical ? `, ${critical} urgent` : ""}` : undefined}
      actions={
        acknowledged.length || hidden ? (
          <div className="seg" role="group" aria-label="Show">
            <button type="button" aria-pressed={view === "open"} onClick={() => setView("open")}>
              Open
            </button>
            {acknowledged.length > 0 && (
              <button type="button" aria-pressed={view === "seen"} onClick={() => setView("seen")}>
                {`Seen ${acknowledged.length}`}
              </button>
            )}
            {hidden > 0 && (
              <button type="button" aria-pressed={view === "hidden"} onClick={() => setView("hidden")}>
                {`Hidden ${hidden}`}
              </button>
            )}
          </div>
        ) : undefined
      }
      bodyClassName="pb-2"
    >
      {list.length ? (
        <ul className="border-t border-rule">
          {shown.map((i) => (
            <InsightRow key={i.id} insight={i} muted={view !== "open"} />
          ))}
        </ul>
      ) : (
        <p className="px-4 pt-1 pb-3 text-sm text-ink-3 md:px-5">
          {view === "open"
            ? ov.freshness.state === "empty"
              ? "Nothing to check yet. Insights appear once transactions are recorded."
              : "Nothing needs you right now. Bills are covered and nothing unusual stands out."
            : "Nothing here."}
        </p>
      )}
      {view === "open" && list.length > limit && (
        <button type="button" className="mx-4 mt-2 text-xs font-semibold text-pen hover:underline md:mx-5" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show ${list.length - limit} more`}
        </button>
      )}
    </Section>
  );
}

/** One finding on one or two lines: what it is, the first piece of evidence, and when it matters. */
export function InsightRow({ insight: i, muted }: { insight: Insight; muted?: boolean }) {
  const drill = useDrill();
  const when = whenText(i);
  const due = i.days !== undefined && i.days <= 0;
  return (
    <li className={cx("flex items-start border-b border-rule last:border-b-0", muted && "opacity-75")}>
      <button
        type="button"
        className="group flex min-w-0 flex-1 items-start gap-2.5 py-2 pl-4 text-left transition-colors hover:bg-paper-2 md:pl-5"
        onClick={() => drill({ kind: "explain", topic: "insight", key: i.id })}
      >
        <span className="mt-px shrink-0">
          <SeverityIcon severity={i.severity} size={15} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className="line-clamp-2 text-[13px] leading-snug font-semibold text-ink group-hover:text-pen">{i.headline}</span>
            {when && <span className={cx("mt-px shrink-0 text-[11px] whitespace-nowrap", due ? "font-semibold text-red" : "text-ink-3")}>{when}</span>}
          </span>
          {i.evidence[0] && <span className="mt-0.5 block truncate text-xs text-ink-3">{i.evidence[0]}</span>}
        </span>
      </button>
      <InsightMenu insight={i} restorable={muted} className="mt-1 mr-2 md:mr-3" />
    </li>
  );
}

/** Seen, snooze, dismiss: what the user did with an insight, by tap or keyboard. */
function InsightMenu({ insight: i, restorable, className }: { insight: Insight; restorable?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const act = useInsightActions();
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  useLayoutEffect(() => () => setOpen(false), []);
  const choose = (state: InsightState["state"] | null, days?: number) => {
    setOpen(false);
    act(i, state, days);
  };
  return (
    <div className={cx("relative shrink-0", className)} ref={ref}>
      <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={`More for “${i.headline}”`} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Ellipsis size={16} aria-hidden />
      </button>
      {open && (
        <div className="anim-pop absolute top-full right-0 z-30 mt-1 w-48 overflow-hidden rounded-md border border-rule-2 bg-paper py-1 shadow-[var(--shadow-pop)]" role="menu">
          {restorable && <MenuItem onClick={() => choose(null)}>Show again</MenuItem>}
          {i.allow.acknowledge && !restorable && <MenuItem onClick={() => choose("acknowledged")}>Mark as seen</MenuItem>}
          {i.allow.snooze &&
            SNOOZE_DAYS.map((d) => (
              <MenuItem key={d} onClick={() => choose("snoozed", d)}>
                {d === 1 ? "Snooze until tomorrow" : `Snooze ${d} days`}
              </MenuItem>
            ))}
          {i.allow.dismiss && <MenuItem onClick={() => choose("dismissed")}>Dismiss</MenuItem>}
        </div>
      )}
    </div>
  );
}

function MenuItem({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" className="block w-full px-3 py-2 text-left text-sm text-ink hover:bg-paper-2" onClick={onClick}>
      {children}
    </button>
  );
}
