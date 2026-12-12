"use client";

import { Plus } from "lucide-react";
import type { BriefPart, Overview } from "@myfinancespace/core/overview";
import { formatDate, formatMonth } from "@myfinancespace/core/format";
import { cx } from "@/components/ui/cx";
import { Tag } from "@/components/ui/primitives";
import { useUI } from "@/components/workspace/state";
import { useWorkspace } from "@/components/workspace/data";
import { useDrill } from "./useOverview";

const day = (iso: string) => formatDate(iso, "d MMM").replace(/^0/, "");

const TONE: Record<NonNullable<Exclude<BriefPart, string>["tone"]>, string> = {
  gain: "text-green",
  loss: "text-red",
  due: "text-red",
  strong: "text-ink",
};

/**
 * The briefing: a few sentences that say what matters, built in the core
 * from the same figures as the rest of the page. Each figure opens the
 * working behind it.
 */
export function Briefing({ ov }: { ov: Overview }) {
  const drill = useDrill();
  return (
    <div className="px-4 py-4 md:px-6">
      <h2 className="label mb-1.5">Briefing</h2>
      <p className="max-w-[74ch] text-[16px] leading-[1.6] text-ink-2 @3xl:text-[17px]">
        {ov.briefing.sentences.map((sentence, i) => (
          <span key={i}>
            {sentence.map((part, j) =>
              typeof part === "string" ? (
                <span key={j}>{part}</span>
              ) : part.target ? (
                <button
                  key={j}
                  type="button"
                  onClick={() => drill(part.target!)}
                  className={cx(
                    "num font-semibold underline decoration-rule-2 decoration-dotted underline-offset-4 hover:decoration-pen focus-visible:decoration-pen",
                    TONE[part.tone ?? "strong"],
                  )}
                >
                  {part.text}
                </button>
              ) : (
                <span key={j} className={cx("num font-semibold", TONE[part.tone ?? "strong"])}>
                  {part.text}
                </span>
              ),
            )}{" "}
          </span>
        ))}
      </p>
    </div>
  );
}

/** How current the records are, on one line under the briefing: what every figure on the page rests on. */
export function RecordsStatus({ ov }: { ov: Overview }) {
  const { inspect } = useUI();
  const ws = useWorkspace();
  const f = ov.freshness;
  const behind = f.state === "stale" || f.state === "lagging";
  const tag =
    f.state === "current" ? <Tag>Up to date</Tag> : behind ? <Tag tone="amber">{`${f.daysSince} days behind`}</Tag> : <Tag>None yet</Tag>;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-rule px-4 py-2 text-xs md:px-6">
      <h2 className="label">Records</h2>
      <span className="flex items-center gap-1.5 text-ink-2">
        Transactions{" "}
        {f.lastActivity ? <span className="num text-ink">{`to ${day(f.lastActivity)}`}</span> : <span className="text-ink-3">none</span>}
        {tag}
      </span>
      <span className="text-ink-2">
        Prices{" "}
        {f.valuations.stale && f.valuations.oldest ? (
          <span className="num text-amber">{`${f.valuations.stale} ${f.valuations.stale === 1 ? "holding" : "holdings"} last priced ${day(f.valuations.oldest)}`}</span>
        ) : ws.holdings.length ? (
          <span className="text-ink">up to date</span>
        ) : (
          <span className="text-ink-3">no holdings</span>
        )}
      </span>
      <span className="text-ink-2">
        Month-end net worth{" "}
        {f.lastSnapshot ? <span className="num text-ink">{formatMonth(f.lastSnapshot, "MMM yyyy")}</span> : <span className="text-ink-3">none yet</span>}
      </span>
      <span className="ml-auto flex items-center gap-3">
        {behind && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => inspect({ kind: "new-transaction", id: "new" })}>
            <Plus size={14} strokeWidth={2.4} aria-hidden />
            Add what&rsquo;s missing
          </button>
        )}
        <button type="button" className="font-medium text-pen hover:underline" onClick={() => inspect({ kind: "explain", id: "freshness" })}>
          Details
        </button>
      </span>
    </div>
  );
}
