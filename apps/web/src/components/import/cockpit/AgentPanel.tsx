"use client";

import { ArrowUp, Bot, Check, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { cx } from "@/components/ui/cx";
import { useProcess, useTick } from "./hooks";
import type { Milestone } from "./process";
import { activityWords, MILESTONE_WORDS } from "./words";

const STATUS: Record<string, { label: string; dot: string }> = {
  working: { label: "Working", dot: "bg-c1 anim-deciding" },
  waiting: { label: "Waiting for you", dot: "bg-amber" },
  ready: { label: "Review ready", dot: "bg-c1" },
  stopped: { label: "Stopped", dot: "bg-red" },
  idle: { label: "Idle", dot: "bg-c-neutral" },
};

/**
 * The import agent, as the supervisor of the import: what it is doing now
 * (from the tool call it is streaming, never its reasoning), how far it has
 * got through the import's steps, its latest words to the user, and a box to
 * tell it something. Its model's name sits small beside it.
 */
export function AgentPanel({ onSend, onRetry, error }: { onSend: (text: string) => void; onRetry: () => void; error?: string }) {
  const agent = useProcess((s) => s.agent);
  const [draft, setDraft] = useState("");
  const { activity, busy } = agent;
  const status = busy ? "working" : activity.code === "stopped" || error ? "stopped" : activity.code === "review-ready" ? "ready" : activity.code === "waiting-user" ? "waiting" : "idle";
  const s = STATUS[status];

  // The AI service can keep the agent waiting before a step: count the seconds it has been at this.
  const now = useTick(busy, 1000);
  const quiet = busy ? Math.max(0, Math.floor((now - agent.since) / 1000)) : 0;

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    onSend(text);
  }

  return (
    <section aria-labelledby="agent-title" className="flex min-w-0 flex-col rounded-md border border-rule-2 bg-paper">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-rule px-3 py-2">
        <Bot size={15} className="shrink-0 text-ink-2" aria-hidden />
        <h2 id="agent-title" className="text-sm font-semibold text-ink">
          Import Agent
        </h2>
        <span className="truncate text-2xs text-ink-3" title="The agent model you chose for imports">
          {agent.model}
        </span>
        <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-ink-2" role="status">
          <span className={cx("size-1.5 rounded-full", s.dot)} aria-hidden />
          {s.label}
        </span>
      </div>

      <div className="space-y-2.5 px-3 py-2.5">
        <p className="flex min-h-5 items-center gap-2 text-sm text-ink" aria-live="polite">
          <span className="font-medium">{activityWords(activity, agent.model)}</span>
          {busy && <Dots />}
          {quiet >= 4 && <span className="num text-xs text-ink-3">{quiet} s</span>}
        </p>
        {quiet >= 14 && activity.code === "starting" && <p className="-mt-1.5 text-xs text-ink-3">This can take a minute when the AI service is busy.</p>}

        <Milestones items={agent.milestones} />

        {agent.note && (
          <p className="border-l-2 border-rule-2 pl-2.5 text-sm text-ink-2 [overflow-wrap:anywhere]">
            <span className="sr-only">The agent says: </span>
            {agent.note}
          </p>
        )}

        {error && (
          <div className="flex flex-wrap items-center gap-2 rounded-sm bg-red-wash px-2.5 py-2 text-sm text-ink" role="alert">
            <span className="min-w-0 flex-1">{error}</span>
            <button type="button" className="btn btn-sm min-h-11 sm:min-h-0" onClick={onRetry}>
              <RotateCcw size={13} aria-hidden /> Try again
            </button>
          </div>
        )}
      </div>

      <form onSubmit={submit} className="mt-auto border-t border-rule p-2">
        <div className="flex items-end gap-1.5 rounded-sm border border-rule-2 bg-paper-2 p-1 focus-within:border-pen">
          <textarea
            id="import-agent-message"
            aria-label="Message to the import agent"
            placeholder="Tell the agent something, e.g. “UPI Lite is my Paytm wallet”"
            enterKeyHint="send"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
            className="min-h-11 min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 text-base leading-snug outline-none placeholder:text-ink-3 focus-visible:outline-none md:min-h-8 md:py-1.5 md:text-sm"
          />
          <button type="submit" className="btn btn-primary btn-icon size-11 md:size-8" aria-label="Send" title="Send" disabled={!draft.trim() || busy}>
            <ArrowUp size={16} aria-hidden />
          </button>
        </div>
        <p className="mt-1.5 px-1 text-2xs text-ink-3">
          Writing here answers any open question in your own words.{" "}
          <Link href="/settings#import" className="text-pen hover:underline">
            Change models
          </Link>
        </p>
      </form>
    </section>
  );
}

function Dots() {
  return (
    <span className="inline-flex gap-0.5" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span key={i} className="anim-deciding size-1 rounded-full bg-ink-3" style={{ animationDelay: `${i * 160}ms` }} />
      ))}
    </span>
  );
}

function Milestones({ items }: { items: Milestone[] }) {
  if (!items.length) return null;
  return (
    <ol className="grid grid-cols-5 gap-1" aria-label="The import’s steps">
      {items.map((m) => (
        <li key={m.code} className="min-w-0" aria-current={m.state === "active" ? "step" : undefined}>
          <span
            className={cx(
              "block h-1 rounded-full transition-colors duration-500",
              m.state === "done" ? "bg-c1" : m.state === "active" ? "milestone-active bg-c1/40" : m.state === "skipped" ? "bg-c-track" : "bg-c-track",
            )}
            aria-hidden
          />
          <span className={cx("mt-1 flex items-center gap-1 text-2xs leading-tight", m.state === "todo" || m.state === "skipped" ? "text-ink-3" : "text-ink-2")}>
            {m.state === "done" && <Check size={10} strokeWidth={3} className="shrink-0 text-c1" aria-hidden />}
            <span className="truncate">{MILESTONE_WORDS[m.code]}</span>
          </span>
          {m.of !== undefined && m.of > 0 && m.state !== "todo" && (
            <span className="num block text-2xs text-ink-3">
              {m.done?.toLocaleString("en-IN")}/{m.of.toLocaleString("en-IN")}
            </span>
          )}
          <span className="sr-only">{m.state === "done" ? "done" : m.state === "active" ? "in progress" : m.state === "skipped" ? "not needed" : "to do"}</span>
        </li>
      ))}
    </ol>
  );
}
