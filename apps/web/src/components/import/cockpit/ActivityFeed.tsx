"use client";

import { Bot, ChevronDown, CircleCheck, Cpu, Info, MessageCircleQuestion, TriangleAlert, User } from "lucide-react";
import { useState } from "react";
import { cx } from "@/components/ui/cx";
import { useProcess } from "./hooks";
import type { FeedEntry, FeedTone } from "./process";

const TONES: Record<FeedTone, { icon: typeof Info; className: string; label: string }> = {
  info: { icon: Info, className: "text-ink-3", label: "Update" },
  done: { icon: CircleCheck, className: "text-c1", label: "Done" },
  input: { icon: MessageCircleQuestion, className: "text-amber", label: "Needs your input" },
  warn: { icon: TriangleAlert, className: "text-amber", label: "Note" },
  agent: { icon: Bot, className: "text-ink-2", label: "The agent" },
  you: { icon: User, className: "text-pen", label: "You" },
  engine: { icon: Cpu, className: "text-c3", label: "Decision Engine" },
};

const SHOWN = 60;
const time = (at: number) => new Date(at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

/**
 * What the importer did, a line a step, newest first: the agent's words to
 * the user and the import's milestones, never its reasoning or raw logs.
 * Lines of a burst (forty rows filed in Food in a few seconds) merge into
 * one. The milestones that need the user are announced politely.
 */
export function ActivityFeed({ className }: { className?: string }) {
  const feed = useProcess((s) => s.feed);
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const shown = (all ? feed : feed.slice(-SHOWN)).slice().reverse();
  const announce = feed.findLast((e) => e.tone === "input" || e.tone === "done" || e.tone === "warn");

  return (
    <section aria-labelledby="feed-title" className={cx("flex min-h-0 min-w-0 flex-col rounded-md border border-rule-2 bg-paper", className)}>
      <button type="button" className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left sm:min-h-0" aria-expanded={open} aria-controls="import-feed" onClick={() => setOpen((v) => !v)}>
        <h2 id="feed-title" className="text-sm font-semibold text-ink">
          Activity
        </h2>
        <span className="num text-xs text-ink-3">{feed.length}</span>
        <ChevronDown size={14} className={cx("ml-auto text-ink-3 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <ol id="import-feed" className="max-h-[18rem] min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-rule py-1" aria-label="Import activity, newest first">
          {shown.map((e, i) => (
            <FeedLine key={e.id} entry={e} fresh={i === 0} />
          ))}
          {!all && feed.length > SHOWN && (
            <li className="px-3 py-1.5">
              <button type="button" className="min-h-11 text-xs text-pen hover:underline sm:min-h-0" onClick={() => setAll(true)}>
                Show all {feed.length}
              </button>
            </li>
          )}
        </ol>
      )}
      <p className="sr-only" aria-live="polite">
        {announce?.text}
      </p>
    </section>
  );
}

function FeedLine({ entry, fresh }: { entry: FeedEntry; fresh: boolean }) {
  const tone = TONES[entry.tone] ?? TONES.info;
  const Icon = tone.icon;
  return (
    <li className={cx("flex gap-2 px-3 py-1 text-xs", fresh && "anim-decision-in")}>
      <time className="num shrink-0 pt-px text-2xs text-ink-3" dateTime={new Date(entry.at).toISOString()}>
        {time(entry.at)}
      </time>
      <Icon size={13} className={cx("mt-px shrink-0", tone.className)} aria-label={tone.label} />
      <span className={cx("min-w-0 [overflow-wrap:anywhere]", entry.tone === "agent" ? "text-ink-2 italic" : "text-ink")}>{entry.text}</span>
    </li>
  );
}
