"use client";

import { ArrowLeft, Cpu, X } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { formatDate } from "@myfinancespace/core/format";
import { accountStandIn, categoryRef, type RowOverride } from "@myfinancespace/core/imports";
import { isLane, rowToggle, type BoardBucket, type BoardItem, type BoardRow } from "@myfinancespace/core/import-progress";
import { Money } from "@/components/ui/money";
import { Facts, Tag } from "@/components/ui/primitives";
import { cx } from "@/components/ui/cx";
import { useCommandChannel, useWorkspace } from "@/components/workspace/data";
import type { Focus } from "./focus";
import { useMoneyFormat, useProcess } from "./hooks";
import { VirtualList } from "./VirtualList";
import { CAUSE_LONG, GROUP_NAMES, groupColor, LANE_HINTS, laneName, SOURCE_WORDS, TYPE_LABEL } from "./words";

/**
 * One row of the statement, or the rows of one bucket, beside the board: what
 * the file says, what the import makes of it and why, and the review's own
 * corrections (leave it out, bring it back, another category). The import
 * carries on underneath; nothing here is saved until the user confirms the
 * review.
 */
export function InspectPanel({
  focus,
  back,
  onOpen,
  onClose,
  overrides,
  onOverride,
}: {
  focus: Focus;
  back?: Focus | null;
  onOpen: (focus: Focus, from?: Focus) => void;
  onClose: () => void;
  overrides: Record<string, RowOverride>;
  onOverride: (row: number, change: RowOverride | null) => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      aria-label={focus.kind === "row" ? "Transaction details" : "Rows in this group"}
      className="anim-inspector fixed top-12 right-0 bottom-0 z-30 flex w-full flex-col border-l border-rule-2 bg-paper shadow-[var(--shadow-pop)] sm:w-[25rem]"
    >
      <div className="flex items-center gap-1 border-b border-rule px-2 py-1.5">
        {back && (
          <button type="button" className="btn btn-ghost btn-icon size-11 sm:size-8" aria-label="Back" title="Back" onClick={() => onOpen(back)}>
            <ArrowLeft size={16} aria-hidden />
          </button>
        )}
        <span className="label px-1">{focus.kind === "row" ? "Transaction" : "Group"}</span>
        <button type="button" className="btn btn-ghost btn-icon ml-auto size-11 sm:size-8" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          <X size={16} aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {focus.kind === "row" ? (
          <RowDetail row={focus.row} overrides={overrides} onOverride={onOverride} />
        ) : (
          <BucketDetail bucketKey={focus.key} onOpen={(row) => onOpen({ kind: "row", row }, focus)} />
        )}
      </div>
    </aside>
  );
}

/* ───────────── A row ───────────── */

const PHASE_WORDS: Record<BoardRow["phase"], string> = {
  waiting: "Waiting for the agent",
  asked: "Waiting for your answer",
  queued: "Queued for the Decision Engine",
  deciding: "The Decision Engine is deciding this payee now",
  settled: "Settled",
};

function RowDetail({ row, overrides, onOverride }: { row: number; overrides: Record<string, RowOverride>; onOverride: (row: number, change: RowOverride | null) => void }) {
  const base = useProcess((s) => s.base);
  const board = useProcess((s) => s.board);
  const plan = useProcess((s) => s.plan);
  const file = useProcess((s) => s.file);
  const ws = useWorkspace();
  const { records } = useCommandChannel();
  const index = base.items.findIndex((i) => i.row === row);
  const item = base.items[index];
  const state = board.rows[index];
  if (!item || !state) return <p className="px-4 py-8 text-center text-sm text-ink-3">This row isn’t in the statement as it’s read now.</p>;

  const t = item.transaction;
  const amount = t?.amount ?? item.amount;
  const accountName = (id: string) => {
    for (const [label, target] of Object.entries(plan.accounts)) if (target.action === "create" && accountStandIn(label) === id) return `${target.name} (new)`;
    return ws.ledgerAccountShort(id);
  };
  const category = state.bucket && !isLane(state.bucket) ? base.categories[state.bucket] : t ? base.categories[t.categoryId] : undefined;
  const table = file.tables[plan.layout.table];
  const headers = table?.rows[plan.layout.headerRow] ?? [];
  const duplicate = item.duplicateOf ? records.transactions.find((x) => x.id === item.duplicateOf) : undefined;
  const override = overrides[String(row)];
  const transfer = t && (t.type === "transfer" || t.type === "card_payment");
  const included = item.status === "new";
  const toggle = rowToggle(item.status, override);
  const options = t && !transfer ? categoryOptions(records.categories, plan.newCategories ?? []).filter((c) => c.income === t.amount > 0 || c.id === t.categoryId) : [];
  const outcome =
    state.phase !== "settled"
      ? PHASE_WORDS[state.phase]
      : state.bucket && isLane(state.bucket)
        ? laneName(state.bucket)
        : state.byEngine && state.bucket !== t?.categoryId
          ? "Filed by the Decision Engine; the plan is catching up"
          : "Classified";

  return (
    <div className="space-y-4 px-4 py-3">
      <div>
        <p className="text-xs text-ink-3">Row {row + 1} of the statement</p>
        <h2 className="mt-0.5 text-base font-semibold text-ink [overflow-wrap:anywhere]">{item.payee || item.description}</h2>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
          {amount !== undefined && <Money value={amount} tone="flow" decimals={2} className="figure text-xl" />}
          <span className="text-sm text-ink-2">{amount !== undefined && (amount > 0 ? "Money in" : "Money out")}</span>
          {item.date && <span className="text-sm text-ink-3">{formatDate(item.date, "d MMM yyyy")}</span>}
        </div>
      </div>

      <div className={cx("rounded-sm px-3 py-2 text-sm", state.phase === "asked" ? "bg-amber-wash" : state.bucket === "lane:failed" ? "bg-red-wash" : "bg-paper-2")}>
        <p className="font-medium text-ink">{outcome}</p>
        {(item.cause && item.cause !== "duplicate" && CAUSE_LONG[item.cause]) || item.reason ? <p className="mt-0.5 text-ink-2">{(item.cause && CAUSE_LONG[item.cause]) || item.reason}</p> : null}
        {state.bucket && isLane(state.bucket) && LANE_HINTS[state.bucket] && <p className="mt-0.5 text-xs text-ink-3">{LANE_HINTS[state.bucket]}</p>}
      </div>

      <Facts
        cols={1}
        items={[
          ["Description", <span key="d" className="[overflow-wrap:anywhere]">{item.description || "—"}</span>],
          ["Payee", item.payee || "—"],
          ["Source in the file", item.label],
          ...(item.tag ? [["Statement’s tag", item.tag] as [ReactNode, ReactNode]] : []),
          ...(t
            ? ([
                ["Account", transfer && t.counterpartyId ? `${accountName(t.accountId)} → ${accountName(t.counterpartyId)}` : accountName(t.accountId)],
                ["Type", TYPE_LABEL[t.type] ?? "Transaction"],
                ["Method", t.method],
              ] as [ReactNode, ReactNode][])
            : []),
          ...(category
            ? [
                [
                  "Category",
                  <span key="c" className="inline-flex flex-wrap items-center gap-1.5">
                    <span className="size-2 rounded-[2px]" style={{ background: groupColor(category.group) }} aria-hidden />
                    {category.name}
                    <span className="text-ink-3">· {GROUP_NAMES[category.group] ?? category.group}</span>
                    {category.isNew && <Tag tone="pen">New</Tag>}
                  </span>,
                ] as [ReactNode, ReactNode],
              ]
            : []),
          ...(t && item.categoryFrom
            ? [["Why this category", state.byEngine ? "The Decision Engine’s decision for this payee" : (SOURCE_WORDS[item.categoryFrom] ?? "The import’s plan")] as [ReactNode, ReactNode]]
            : []),
        ]}
      />

      {state.decision && <DecisionDetail decision={state.decision} />}

      {item.status === "duplicate" && (
        <div className="rounded-sm border border-rule px-3 py-2 text-sm">
          <p className="font-medium text-ink">Already in your ledger</p>
          {duplicate ? (
            <p className="mt-0.5 text-ink-2">
              {formatDate(duplicate.date, "d MMM yyyy")} · {duplicate.description} · <Money value={duplicate.amount} tone="flow" decimals={2} /> · {ws.ledgerAccountShort(duplicate.accountId)}
            </p>
          ) : (
            <p className="mt-0.5 text-ink-3">{item.reason ?? "A transaction with the same date, amount and account."}</p>
          )}
        </div>
      )}

      {t && (toggle || options.length > 0) && (
        <div className="space-y-2 border-t border-rule pt-3">
          <p className="label">Your corrections</p>
          {toggle && (
            <label className="flex min-h-11 items-center gap-2.5 text-sm text-ink sm:min-h-8">
              <input type="checkbox" className="size-4 accent-[var(--pen)]" checked={included} onChange={() => onOverride(row, toggle)} />
              Import this transaction
            </label>
          )}
          {options.length > 0 && t && (
            <label className="block text-sm">
              <span className="text-ink-3">Category</span>
              <select className="select mt-1 h-11 w-full text-sm md:h-9" value={t.categoryId} onChange={(e) => onOverride(row, { categoryId: e.target.value })}>
                {!options.some((o) => o.id === t.categoryId) && <option value={t.categoryId}>{base.categories[t.categoryId]?.name ?? "—"}</option>}
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {override && (
            <button type="button" className="min-h-11 text-xs text-pen hover:underline sm:min-h-0" onClick={() => onOverride(row, null)}>
              Undo my changes to this row
            </button>
          )}
          <p className="text-xs text-ink-3">Your changes go with the import when you confirm the review. Nothing is saved before that.</p>
        </div>
      )}

      {item.cells.some(Boolean) && (
        <div>
          <p className="label mb-1">As the file has it</p>
          <dl className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-x-3 gap-y-0.5 rounded-sm bg-paper-2 px-3 py-2 text-xs">
            {item.cells.map((cell, i) =>
              cell ? (
                <div key={i} className="contents">
                  <dt className="truncate text-ink-3">{headers[i] || `Column ${i + 1}`}</dt>
                  <dd className="text-ink [overflow-wrap:anywhere]">{cell}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </div>
      )}
    </div>
  );
}

function DecisionDetail({ decision }: { decision: NonNullable<BoardRow["decision"]> }) {
  return (
    <div className="rounded-sm border border-rule px-3 py-2 text-sm">
      <p className="flex items-center gap-1.5 font-medium text-ink">
        <Cpu size={13} className="text-c3" aria-hidden /> Decision Engine
      </p>
      <p className="mt-0.5 text-ink-2">
        {decision.outcome === "filed" ? `Filed ${decision.payee} in ${decision.category}` : decision.outcome === "left" ? `Left ${decision.payee} with the catch-all: none of your categories fit well enough` : "The request was refused"}
        {decision.confidence !== undefined && `, ${Math.round(decision.confidence * 100)}% sure`}.
      </p>
      {decision.top && decision.top.length > 0 && (
        <ul className="mt-2 space-y-1" aria-label="Its likeliest choices">
          {decision.top.slice(0, 4).map((o) => (
            <li key={o.name} className="grid grid-cols-[minmax(0,1fr)_5rem_2.5rem] items-center gap-2 text-xs">
              <span className={cx("truncate", o.unsure ? "text-ink-3 italic" : "text-ink-2")}>{o.unsure ? "None of these" : o.name}</span>
              <span className="h-1 overflow-hidden rounded-full bg-c-track" aria-hidden>
                <span className="anim-bar block h-full bg-c3" style={{ width: `${Math.round(o.p * 100)}%` }} />
              </span>
              <span className="num text-right text-ink-3">{Math.round(o.p * 100)}%</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ───────────── A bucket ───────────── */

function BucketDetail({ bucketKey, onOpen }: { bucketKey: string; onOpen: (row: number) => void }) {
  const base = useProcess((s) => s.base);
  const board = useProcess((s) => s.board);
  const format = useMoneyFormat();
  const asked = bucketKey === "asked";
  const category = asked || isLane(bucketKey) ? undefined : base.categories[bucketKey];
  const bucket: BoardBucket | undefined = board.buckets.find((b) => b.key === bucketKey);
  const items: BoardItem[] = [];
  board.rows.forEach((r, i) => {
    if (asked ? r.phase === "asked" : r.bucket === bucketKey) items.push(base.items[i]);
  });
  const name = category?.name ?? (asked || isLane(bucketKey) ? laneName(bucketKey) : "Category");

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-rule px-4 py-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
          {category && <span className="size-2.5 rounded-[2px]" style={{ background: groupColor(category.group) }} aria-hidden />}
          {name}
          {category?.isNew && <Tag tone="pen">New</Tag>}
        </h2>
        {(asked || isLane(bucketKey)) && LANE_HINTS[bucketKey] && <p className="text-sm text-ink-3">{LANE_HINTS[bucketKey]}</p>}
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div>
            <dt className="label">Rows</dt>
            <dd className="figure text-ink">{items.length.toLocaleString("en-IN")}</dd>
          </div>
          {bucket && bucket.moneyOut !== 0 && (
            <div>
              <dt className="label">Out</dt>
              <dd className="num text-ink">{format(bucket.moneyOut)}</dd>
            </div>
          )}
          {bucket && bucket.moneyIn !== 0 && (
            <div>
              <dt className="label">In</dt>
              <dd className="num text-green">{format(bucket.moneyIn)}</dd>
            </div>
          )}
        </dl>
        {bucket && (bucket.byEngine > 0 || bucket.unsure > 0 || bucket.refunds > 0) && (
          <p className="text-xs text-ink-3">
            {[
              bucket.byEngine > 0 && `${bucket.byEngine} filed by the Decision Engine`,
              bucket.unsure > 0 && `${bucket.unsure} the engine couldn’t place`,
              bucket.refunds > 0 && `${bucket.refunds} refund${bucket.refunds === 1 ? "" : "s"}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </div>
      <VirtualList
        items={items}
        rowHeight={52}
        itemKey={(i) => i.row}
        className="min-h-0 flex-1"
        label={`Rows in ${name}`}
        empty={<p className="px-4 py-8 text-center text-sm text-ink-3">No rows here right now.</p>}
        render={(item) => {
          const amount = item.transaction?.amount ?? item.amount;
          return (
            <button type="button" onClick={() => onOpen(item.row)} className="flex h-full w-full items-center gap-2.5 border-b border-rule px-4 text-left hover:bg-paper-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink">{item.payee || item.description}</span>
                <span className="block truncate text-2xs text-ink-3">
                  {item.date ? formatDate(item.date, "d MMM yyyy") : `Row ${item.row + 1}`} · {item.label}
                </span>
              </span>
              {amount !== undefined && <span className={cx("num shrink-0 text-sm", amount > 0 ? "text-green" : "text-ink")}>{format(amount)}</span>}
            </button>
          );
        }}
      />
    </div>
  );
}

/** The categories a row can be moved to, as the review has always offered them: the user's and the plan's new ones, transfers aside. */
export function categoryOptions(categories: readonly { id: string; name: string; group: string }[], newCategories: readonly { key: string; name: string; group: string }[]) {
  return [
    ...categories.filter((c) => c.group !== "transfers").map((c) => ({ id: c.id, name: c.name, income: c.group === "income" })),
    ...newCategories.filter((c) => c.group !== "transfers").map((c) => ({ id: categoryRef(c.key), name: `${c.name} (new)`, income: c.group === "income" })),
  ];
}
