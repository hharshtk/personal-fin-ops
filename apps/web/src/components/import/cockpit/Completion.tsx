"use client";

import { AlertTriangle, ArrowUpDown, CircleAlert, CircleCheck, Search } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { formatDate } from "@myfinancespace/core/format";
import { importReviewSummary, rowToggle } from "@myfinancespace/core/import-progress";
import { commitIds, planImport, type ImportDetail, type ImportPlan, type ImportProposalOutcome, type ImportRow, type RowOverride } from "@myfinancespace/core/imports";
import { SegmentBar } from "@/components/charts/SegmentBar";
import { Money } from "@/components/ui/money";
import { DateMark, Tag } from "@/components/ui/primitives";
import { cx } from "@/components/ui/cx";
import { useCommandChannel, useWorkspace } from "@/components/workspace/data";
import { newRecordId, useSend, useUI } from "@/components/workspace/state";
import type { Focus } from "./focus";
import { AnimatedNumber, useMoneyFormat, useProcess } from "./hooks";
import { categoryOptions } from "./InspectPanel";
import { VirtualList } from "./VirtualList";

type Filter = "new" | "duplicate" | "out";
type SortKey = "row" | "date" | "amount" | "payee" | "category";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "new", label: "To add" },
  { id: "duplicate", label: "Already there" },
  { id: "out", label: "Left out" },
];
const SORTS: { id: SortKey; label: string }[] = [
  { id: "row", label: "Statement order" },
  { id: "date", label: "Date" },
  { id: "amount", label: "Amount" },
  { id: "payee", label: "Payee" },
  { id: "category", label: "Category" },
];
const SERIES = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)"];

const inFilter = (row: ImportRow, filter: Filter) => (filter === "out" ? row.status === "skipped" || row.status === "failed" : row.status === filter);
const isTransfer = (type: string | undefined) => type === "transfer" || type === "card_payment";

const wideQuery = "(min-width: 768px)";
function useWide(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(wideQuery);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(wideQuery).matches,
    () => true,
  );
}

/**
 * The import, classified and not yet saved (`proposeImport`): what it adds
 * at a glance, then every row as it will be saved, worked out in the browser
 * with the core's `planImport` from the same file and plan the server will
 * use. The user can leave rows out, bring a duplicate back, or change a
 * category; those choices are row overrides in the plan the commit sends.
 * Confirming sends `imports.commit`, which the server checks again (Article
 * 3: plan, then commit). Nothing is saved before that.
 */
export function Completion({
  importId,
  detail,
  summary,
  overrides,
  onOverride,
  onOutcome,
  onOpen,
}: {
  importId: string;
  detail: ImportDetail;
  summary: string;
  overrides: Record<string, RowOverride>;
  onOverride: (row: number, change: RowOverride | null) => void;
  onOutcome: (outcome: ImportProposalOutcome) => void;
  onOpen: (focus: Focus) => void;
}) {
  const ws = useWorkspace();
  const { records } = useCommandChannel();
  const send = useSend();
  const { toast } = useUI();
  const resolvedByYou = useProcess((s) => s.resolvedByYou);
  const engine = useProcess((s) => s.engine);
  const format = useMoneyFormat(true);
  const wide = useWide();
  const [filter, setFilter] = useState<Filter>("new");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "row", desc: false });
  const [asking, setAsking] = useState(false);
  const [request, setRequest] = useState("");
  const [saving, setSaving] = useState(false);

  const plan: ImportPlan = { ...detail.plan, rows: overrides };
  const preview = planImport(records, detail.file, plan, { today: ws.today, importId });

  const categoryNames = new Map([...records.categories, ...preview.records.categories].map((c) => [c.id, c.name]));
  const categoryGroups = new Map([...records.categories, ...preview.records.categories].map((c) => [c.id, c.group]));
  const options = categoryOptions(records.categories, detail.plan.newCategories ?? []);
  const newAccountNames = new Map([...preview.records.accounts, ...preview.records.cards].map((a) => [a.id, a.name]));
  const accountName = (id: string) => newAccountNames.get(id) ?? ws.ledgerAccountShort(id);

  const summed = importReviewSummary(preview);
  const counts = { new: summed.added, duplicate: summed.duplicates, out: summed.leftOut } satisfies Record<Filter, number>;
  const blocked = preview.problems.length > 0 || summed.added === 0;
  const changedByYou = Object.keys(overrides).length;

  // Where the money out goes, by category: the six largest and the rest together (shares of a whole, so sizes, not signs).
  const spent = summed.categories.filter((c) => c.moneyOut < 0);
  const rest = spent.slice(6).reduce((s, c) => s - c.moneyOut, 0);
  const segments = [
    ...spent.slice(0, 6).map((c, i) => ({ key: c.id, label: categoryNames.get(c.id) ?? "Category", value: -c.moneyOut, color: SERIES[i % SERIES.length] })),
    ...(rest > 0 ? [{ key: "rest", label: "Everything else", value: rest, color: "var(--c-neutral)" }] : []),
  ];

  // The review's rows: the filter, the search, the order.
  const needle = query.trim().toLowerCase();
  const shown = preview.rows.filter((r) => {
    if (!inFilter(r, filter)) return false;
    if (!needle) return true;
    const t = r.transaction;
    return [t?.description, r.payee, r.label, r.tag, t && categoryNames.get(t.categoryId)].some((s) => s?.toLowerCase().includes(needle));
  });
  const value = (r: ImportRow): string | number => {
    const t = r.transaction;
    switch (sort.key) {
      case "date":
        return t?.date ?? "";
      case "amount":
        return t?.amount ?? 0;
      case "payee":
        return (r.payee || t?.description || "").toLowerCase();
      case "category":
        return (t ? (categoryNames.get(t.categoryId) ?? "") : "").toLowerCase();
      default:
        return r.row;
    }
  };
  const sorted = sort.key === "row" && !sort.desc ? shown : [...shown].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    const c = x < y ? -1 : x > y ? 1 : a.row - b.row;
    return sort.desc ? -c : c;
  });

  async function confirm() {
    if (blocked || saving) return;
    setSaving(true);
    const ids = commitIds(preview, newRecordId);
    const final = planImport(records, detail.file, plan, { today: ws.today, importId, ids });
    const outcome: ImportProposalOutcome = {
      status: "imported",
      transactions: final.records.transactions.length,
      duplicatesSkipped: summed.duplicates,
      accountsCreated: final.records.accounts.length + final.records.cards.length,
      categoriesCreated: final.records.categories.length,
    };
    const ok = await send({ type: "imports.commit", id: importId, commit: { plan, ids }, records: final.records });
    setSaving(false);
    if (!ok) return;
    toast({
      message: `Imported ${outcome.transactions} transaction${outcome.transactions === 1 ? "" : "s"}`,
      tone: "success",
      action: { label: "Undo", run: () => void send({ type: "imports.delete", id: importId }) },
    });
    onOutcome(outcome);
  }

  const metrics: { label: string; value: React.ReactNode; note?: React.ReactNode }[] = [
    { label: "Analyzed", value: <AnimatedNumber value={summed.rows} />, note: "rows in the statement" },
    { label: "Ready to import", value: <AnimatedNumber value={summed.added} />, note: summed.firstDate && summed.lastDate ? `${formatDate(summed.firstDate, "d MMM")} – ${formatDate(summed.lastDate, "d MMM yyyy")}` : undefined },
    { label: "Duplicates excluded", value: <AnimatedNumber value={summed.duplicates} />, note: "already in your ledger" },
    { label: "Internal transfers", value: <AnimatedNumber value={summed.transfers} /> },
    { label: "Refunds", value: <AnimatedNumber value={summed.refunds} /> },
    { label: "Money out", value: <Money value={summed.moneyOut} className="figure" /> },
    { label: "Money in", value: <Money value={summed.moneyIn} tone="flow" className="figure" /> },
    {
      label: "Settled with you",
      value: <AnimatedNumber value={resolvedByYou + changedByYou} />,
      note: changedByYou ? `${changedByYou} row${changedByYou === 1 ? "" : "s"} you changed` : resolvedByYou ? "through your answers" : "nothing needed you",
    },
    {
      label: "Exceptions",
      value: <AnimatedNumber value={preview.problems.length + summed.unreadable} />,
      note: [preview.problems.length && `${preview.problems.length} to settle`, summed.unreadable && `${summed.unreadable} unreadable`, engine.status === "done" && engine.unsure && `${engine.unsure} payees in the catch-all`].filter(Boolean).join(" · ") || "none",
    },
  ];

  return (
    <section aria-labelledby="completion-title" className="import-complete rounded-md border border-rule-2 bg-paper">
      <div className="flex flex-wrap items-start gap-3 border-b border-rule px-3 py-3 md:px-4">
        <CircleCheck size={22} className="import-complete-mark mt-0.5 shrink-0 text-c1" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 id="completion-title" className="flex flex-wrap items-center gap-2 text-base font-semibold text-ink">
            Classification complete
            <Tag tone="amber">Not saved yet</Tag>
          </h2>
          <p className="mt-1 text-sm text-ink-2">{summary}</p>
          <p className="mt-1 text-xs text-ink-3">Check it below. Nothing reaches your ledger until you confirm the import.</p>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-px border-b border-rule bg-rule sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-9 [&>div]:bg-paper [&>div]:px-3 [&>div]:py-2.5 md:[&>div]:px-4">
        {metrics.map((m) => (
          <div key={m.label} className="min-w-0">
            <dt className="label truncate">{m.label}</dt>
            <dd className="figure mt-0.5 text-xl text-ink tabular-nums">{m.value}</dd>
            {m.note && <dd className="truncate text-xs text-ink-3">{m.note}</dd>}
          </div>
        ))}
      </dl>

      <div className="grid gap-4 border-b border-rule px-3 py-3 md:px-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <p className="label mb-2">Money out by category</p>
          {segments.length ? (
            <>
              <SegmentBar segments={segments} variant="tall" label="Money out by category" showLegend={false} />
              <ul className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                {summed.categories.slice(0, 10).map((c, i) => (
                  <li key={c.id} className="flex min-w-0 items-center gap-1.5">
                    <span className="size-2 shrink-0 rounded-[2px]" style={{ background: i < 6 && c.moneyOut < 0 ? SERIES[i] : "var(--c-neutral)" }} aria-hidden />
                    <button type="button" className="min-h-11 min-w-0 truncate text-left text-ink-2 hover:text-ink hover:underline sm:min-h-0" onClick={() => onOpen({ kind: "bucket", key: c.id })}>
                      {categoryNames.get(c.id) ?? "Category"}
                    </button>
                    {categoryGroups.get(c.id) === "income" && <span className="text-ink-3">(in)</span>}
                    <span className="num ml-auto shrink-0 text-ink-3">
                      {c.rows} · {format(c.moneyOut || c.moneyIn)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-ink-3">No spending in this import.</p>
          )}
        </div>
        <div className="min-w-0">
          <p className="label mb-2">By account</p>
          <ul className="space-y-1 text-sm">
            {summed.accounts.map((a) => (
              <li key={a.id} className="flex min-w-0 items-baseline gap-2">
                <span className="min-w-0 truncate text-ink">{accountName(a.id)}</span>
                {newAccountNames.has(a.id) && <Tag tone="pen">New</Tag>}
                <span className="num ml-auto shrink-0 text-xs text-ink-3">
                  {a.rows} row{a.rows === 1 ? "" : "s"} · <Money value={a.net} tone="flow" compact />
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {(preview.records.accounts.length > 0 || preview.records.cards.length > 0 || preview.records.categories.length > 0) && (
        <div className="space-y-1 border-b border-rule px-3 py-2.5 text-sm md:px-4">
          {[...preview.records.accounts, ...preview.records.cards].map((a) => (
            <p key={a.id}>
              <Tag tone="pen">New</Tag> <span className="font-medium text-ink">{a.name}</span>{" "}
              <span className="text-ink-3">
                {"kind" in a ? (a.kind === "wallet" ? "wallet" : `${a.kind} account`) : "credit card"}, opening balance <Money value={a.openingBalance} /> on {formatDate(a.openingBalanceOn, "d MMM yyyy")}
              </span>
            </p>
          ))}
          {preview.records.categories.length > 0 && (
            <p>
              <Tag tone="pen">New</Tag> <span className="text-ink-3">{preview.records.categories.length === 1 ? "category" : "categories"}</span>{" "}
              <span className="font-medium text-ink">{preview.records.categories.map((c) => c.name).join(", ")}</span>
            </p>
          )}
        </div>
      )}

      {(preview.problems.length > 0 || preview.warnings.length > 0) && (
        <ul className="space-y-1.5 border-b border-rule px-3 py-2.5 text-sm md:px-4">
          {preview.problems.map((p) => (
            <li key={p} className="flex gap-2 text-red">
              <CircleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
              <span>{p}</span>
            </li>
          ))}
          {preview.warnings.map((w) => (
            <li key={w} className="flex gap-2 text-ink-2">
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber" aria-hidden />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-2 border-b border-rule px-2 py-1.5 md:flex-row md:items-center md:px-3">
        <div role="tablist" aria-label="Rows" className="flex gap-1 overflow-x-auto">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cx("min-h-11 shrink-0 rounded-sm px-3 text-sm sm:min-h-8", filter === f.id ? "bg-pen-wash font-semibold text-pen" : "text-ink-2 hover:bg-paper-2")}
            >
              {f.label} <span className="num text-ink-3">{counts[f.id]}</span>
            </button>
          ))}
        </div>
        <div className="flex gap-2 md:ml-auto">
          <label className="relative min-w-0 flex-1 md:w-56 md:flex-none">
            <span className="sr-only">Search rows</span>
            <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" aria-hidden />
            <input type="search" className="input h-11 pl-8 text-base md:h-8 md:text-sm" placeholder="Search rows" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <label className="flex items-center gap-1">
            <span className="sr-only">Sort by</span>
            <select className="select h-11 text-sm md:h-8" value={sort.key} onChange={(e) => setSort({ key: e.target.value as SortKey, desc: e.target.value === "amount" })}>
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-ghost btn-icon size-11 md:size-8" aria-label={sort.desc ? "Descending: reverse it" : "Ascending: reverse it"} title="Reverse the order" onClick={() => setSort((s) => ({ ...s, desc: !s.desc }))}>
              <ArrowUpDown size={14} aria-hidden />
            </button>
          </label>
        </div>
      </div>

      <VirtualList
        items={sorted}
        rowHeight={wide ? 52 : 100}
        itemKey={(r) => r.row}
        className="h-[32rem] max-h-[70dvh]"
        label={`${FILTERS.find((f) => f.id === filter)!.label} rows`}
        empty={<p className="px-4 py-6 text-center text-sm text-ink-3">{needle ? "No rows match." : "No rows here."}</p>}
        render={(r) => {
          const t = r.transaction;
          const override = overrides[String(r.row)];
          const toggle = rowToggle(r.status, override);
          const included = r.status === "new";
          const transfer = t && isTransfer(t.type);
          const rowOptions = t && !transfer ? options.filter((c) => c.income === t.amount > 0 || c.id === t.categoryId) : [];
          return (
            <div className="grid h-full grid-cols-[2.75rem_minmax(0,1fr)_auto] content-center items-center gap-x-2 border-b border-rule px-1 md:grid-cols-[2.75rem_3.5rem_minmax(0,1fr)_12rem_8rem] md:px-2">
              <label className="grid size-11 place-items-center">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--pen)]"
                  checked={included}
                  disabled={!toggle}
                  onChange={() => toggle && onOverride(r.row, toggle)}
                  aria-label={`${included ? "Leave out" : "Include"} row ${r.row + 1}: ${r.payee || "entry"}`}
                />
              </label>
              <div className="hidden md:block">{t ? <DateMark date={t.date} /> : <span className="text-xs text-ink-3">row {r.row + 1}</span>}</div>
              <button type="button" className="min-w-0 text-left" onClick={() => onOpen({ kind: "row", row: r.row })}>
                <span className={cx("block truncate text-sm hover:underline", included ? "text-ink" : "text-ink-3")}>{t?.description ?? (r.payee || r.cells.filter(Boolean).join(" · "))}</span>
                <span className="block truncate text-xs text-ink-3">
                  <span className="md:hidden">{t ? `${formatDate(t.date, "d MMM")} · ` : ""}</span>
                  {t ? (transfer && t.counterpartyId ? `${accountName(t.accountId)} → ${accountName(t.counterpartyId)}` : accountName(t.accountId)) : r.label}
                  {r.reason && <span className={cx(r.status === "failed" && "text-red")}> · {r.reason}</span>}
                </span>
              </button>
              <div className="text-right md:order-last">{t ? <Money value={t.amount} tone="flow" className={cx("num text-sm font-medium", !included && "text-ink-3")} decimals={2} /> : null}</div>
              <div className="col-span-2 col-start-2 md:col-span-1 md:col-start-auto">
                {t && transfer && <span className="text-sm text-ink-3">Transfer</span>}
                {t && !transfer && (
                  <select className="select h-11 w-full text-sm md:h-8" aria-label={`Category for ${t.description}`} value={t.categoryId} onChange={(e) => onOverride(r.row, { categoryId: e.target.value })}>
                    {!rowOptions.some((o) => o.id === t.categoryId) && <option value={t.categoryId}>{categoryNames.get(t.categoryId) ?? "—"}</option>}
                    {rowOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          );
        }}
      />

      <div className="space-y-3 border-t border-rule px-3 py-3 md:px-4">
        {asking ? (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (request.trim()) onOutcome({ status: "changes-requested", request: request.trim() });
            }}
          >
            <label htmlFor={`changes-${importId}`} className="text-sm font-medium text-ink">
              What should change?
            </label>
            <textarea
              id={`changes-${importId}`}
              className="input min-h-11 text-base md:text-sm"
              rows={2}
              placeholder="e.g. The Swiggy rows are work lunches: file them under Reimbursable"
              value={request}
              onChange={(e) => setRequest(e.target.value)}
              autoFocus
            />
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn btn-primary min-h-11 sm:min-h-0" disabled={!request.trim()}>
                Send to the importer
              </button>
              <button type="button" className="btn btn-ghost min-h-11 sm:min-h-0" onClick={() => setAsking(false)}>
                Back
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <button type="button" className="btn btn-primary min-h-11 sm:min-h-0" disabled={blocked || saving} onClick={() => void confirm()}>
              {saving ? "Saving…" : `Import ${summed.added} transaction${summed.added === 1 ? "" : "s"}`}
            </button>
            <button type="button" className="btn min-h-11 sm:min-h-0" onClick={() => setAsking(true)}>
              Ask for changes
            </button>
            <button type="button" className="btn btn-ghost min-h-11 sm:min-h-0" onClick={() => onOutcome({ status: "dismissed" })}>
              Not now
            </button>
            {blocked && <p className="text-sm text-ink-3 sm:ml-1">{summed.added ? "Settle the problems above first: ask for changes." : "There’s nothing new to add."}</p>}
          </div>
        )}
      </div>
    </section>
  );
}
