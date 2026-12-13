import { payeeDecisionRequest, filingOptions, type FilingOption } from "./import-decisions";
import {
  categoryRef,
  payeeKey,
  payeesToFile,
  readRows,
  type CategorySource,
  type ImportFile,
  type ImportPlan,
  type ImportPreview,
  type ImportRowCause,
  type ImportRowStatus,
  type PayeeDecision,
  type PayeeToFile,
  type RowOverride,
} from "./imports";
import { fromMinorUnits, toMinorUnits } from "./money";
import type { CategoryGroup, ISODate, Transaction } from "./types";
import type { WorkspaceData } from "./workspace";

/**
 * Where a statement import stands, row by row, while the import agent and the
 * decision model work on it: what the import page's live board shows, and
 * what a phone app would show the same way (CONSTITUTION.md, Article 2).
 *
 * It reads only what the importer really did, never a guess:
 * - the plan as the agent stored it: `planImport` on it says where each row
 *   stands now, exactly as a commit would save it (`boardBase`);
 * - the decision model's run, from `categorisePayees`'s streamed progress:
 *   the payees on their way and each payee's decision as it lands
 *   (`BoardLive.run`);
 * - the forms the importer is waiting on, and the rows they mention.
 *
 * A row is shown in a category only when the plan, or a decision that has
 * landed, files it there. Everything here is pure: the caller passes the
 * clock-free inputs and stamps any times itself.
 */

/* ───────────── The rows ───────────── */

/** A row of the statement as the board shows it. */
export interface BoardItem {
  row: number;
  date?: ISODate;
  /** As the file reads it, from its own account's side: positive is money in. */
  amount?: number;
  payee: string;
  /** `payeeKey(payee)`: how the decision model's payees match rows. */
  key: string;
  description: string;
  /** The source the row belongs to: the file's account column, or the plan's default label. */
  label: string;
  tag?: string;
  status: ImportRowStatus;
  cause?: ImportRowCause;
  reason?: string;
  /** What it is saved as, once the plan gives it a transaction. */
  transaction?: Transaction;
  categoryFrom?: CategorySource;
  duplicateOf?: string;
  cells: string[];
}

export interface BoardCategory {
  id: string;
  name: string;
  group: CategoryGroup;
  /** A category the import adds. */
  isNew: boolean;
}

/** Where the plan puts every row, worked out once per plan (`planImport` and `readRows`). */
export interface BoardBase {
  items: BoardItem[];
  /** The categories rows can be filed in, the user's and the plan's new ones, by id (`new:<key>` for new ones). */
  categories: Record<string, BoardCategory>;
  /** The payees the decision model files now, busiest first, as `categorisePayees` picks them. */
  toFile: PayeeToFile[];
  options: FilingOption[];
  /** Each source label in the file. */
  sources: string[];
  /** The default label of a statement without an account column. */
  defaultLabel: string;
}

/** Causes that leave a row for the importer (or the user) to settle. */
const UNSETTLED: ReadonlySet<ImportRowCause> = new Set(["unsettled-account", "no-category", "one-sided-transfer"]);

/** Whether the importer still has to settle a row: which account, which category, or a transfer's other side. */
export const isUnsettled = (item: Pick<BoardItem, "status" | "cause">) => item.status === "skipped" && item.cause !== undefined && UNSETTLED.has(item.cause);

/**
 * Every row of the file under `plan`, with what `planImport` makes of it.
 * `preview` is `planImport(data, file, plan, …)` for the same plan.
 */
export function boardBase(data: Pick<WorkspaceData, "categories">, file: ImportFile, plan: ImportPlan, preview: ImportPreview): BoardBase {
  const defaultLabel = plan.defaultAccount?.trim() || "Statement";
  const read = file.tables[plan.layout.table] ? readRows(file, plan.layout, defaultLabel) : [];
  const byRow = new Map(read.map((r) => [r.row, r]));
  const items: BoardItem[] = preview.rows.map((r) => {
    const rr = byRow.get(r.row);
    const t = r.transaction;
    return {
      row: r.row,
      date: rr?.date ?? t?.date,
      amount: rr?.amount ?? t?.amount,
      payee: r.payee,
      key: payeeKey(r.payee),
      description: rr?.description || t?.description || r.cells.filter(Boolean).join(" · "),
      label: r.label,
      ...(r.tag && { tag: r.tag }),
      status: r.status,
      ...(r.cause && { cause: r.cause }),
      ...(r.reason && { reason: r.reason }),
      ...(t && { transaction: t }),
      ...(r.categoryFrom && { categoryFrom: r.categoryFrom }),
      ...(r.duplicateOf && { duplicateOf: r.duplicateOf }),
      cells: r.cells,
    };
  });

  const categories: Record<string, BoardCategory> = {};
  for (const c of data.categories) categories[c.id] = { id: c.id, name: c.name, group: c.group, isNew: false };
  for (const c of plan.newCategories ?? []) categories[categoryRef(c.key)] = { id: categoryRef(c.key), name: c.name, group: c.group, isNew: true };
  for (const c of preview.records.categories) categories[c.id] ??= { id: c.id, name: c.name, group: c.group, isNew: true };

  return {
    items,
    categories,
    toFile: payeesToFile(preview, 2000),
    options: filingOptions(data.categories, plan.newCategories ?? []),
    sources: [...new Set(items.map((i) => i.label))],
    defaultLabel,
  };
}

/* ───────────── What is happening now ───────────── */

/** The decision model's current run, from `categorisePayees`'s streamed progress. */
export interface EngineRun {
  /** Payees the run files (`FilingProgress.total`): the busiest of `BoardBase.toFile`. */
  total: number;
  /** Payees whose decision is on its way, by name. */
  deciding: readonly string[];
  /** Decisions this run has made so far, by payee key. */
  decided: Readonly<Record<string, PayeeDecision>>;
  /** The run is over: it gave its final output, or stopped. */
  done: boolean;
  /**
   * Its decisions are kept in the plan, or will be: the run is going, or it
   * finished. A run that stopped kept only what the stored plan shows.
   */
  keeps: boolean;
}

export interface BoardLive {
  /** The latest run, while it runs and once it is done. */
  run?: EngineRun;
  /** Every decision the decision model has made on this import, by payee key, the latest kept: what a row's category rests on. */
  decisions?: Readonly<Record<string, PayeeDecision>>;
  /** Rows the importer is asking the user about (questions that mention them, accounts to add). */
  asked?: readonly number[];
  /** The importer is waiting on the user: every unsettled row waits with the questions. */
  waitingOnUser?: boolean;
}

/**
 * Where a row stands:
 * - `waiting`: not settled yet, for the agent to settle;
 * - `asked`: the importer is waiting on the user about it;
 * - `queued`: in the decision model's run, its payee not decided yet;
 * - `deciding`: its payee's decision is on its way;
 * - `settled`: it has its outcome, in `bucket`.
 */
export type BoardPhase = "waiting" | "asked" | "queued" | "deciding" | "settled";

/** Buckets that aren't a category. Open (Article 5): show an unknown lane as "Other". */
export const LANES = {
  duplicate: "lane:duplicate",
  excluded: "lane:excluded",
  failed: "lane:failed",
} as const;
export type LaneKey = (typeof LANES)[keyof typeof LANES];
export const isLane = (bucket: string): bucket is LaneKey => bucket.startsWith("lane:");

export interface BoardRow {
  row: number;
  phase: BoardPhase;
  /** Settled rows: the category id it is filed in (`new:<key>` for a new one), or a lane. */
  bucket?: string;
  /** The decision model's decision on the row's payee, when the row's category rests on it. */
  decision?: PayeeDecision;
  /** Filed by a decision that landed before the stored plan caught up with it. */
  byEngine?: boolean;
}

export interface BoardBucket {
  key: string;
  kind: "category" | "lane";
  rows: number;
  /** Sums of the rows' amounts, as they will be saved. */
  moneyIn: number;
  moneyOut: number;
  /** Rows saved as refunds. */
  refunds: number;
  /** Rows the decision model filed here. */
  byEngine: number;
  /** Rows the decision model couldn't place, which stay in this (catch-all) category. */
  unsure: number;
}

export interface BoardCounts {
  /** Rows read from the statement. */
  total: number;
  /** Rows with their outcome: classified, duplicate, left out or unreadable. */
  settled: number;
  /** Rows that will be saved, each with its account and category. */
  classified: number;
  /** Of those, rows the decision model filed. */
  byEngine: number;
  duplicates: number;
  /** Left out by choice. */
  excluded: number;
  failed: number;
  waiting: number;
  asked: number;
  queued: number;
  deciding: number;
  /** Classified rows that move money between the user's own accounts. */
  transfers: number;
  refunds: number;
  /** Distinct payees among the rows. */
  payees: number;
  sources: number;
  /** Sources the plan has settled (an account, a new account, or left out). */
  settledSources: number;
}

export interface Board {
  /** In the order of `BoardBase.items`. */
  rows: BoardRow[];
  /** Buckets with rows, categories first by rows, then lanes. */
  buckets: BoardBucket[];
  counts: BoardCounts;
}

const round = (n: number) => fromMinorUnits(toMinorUnits(n));
const isTransfer = (t: Transaction | undefined) => t?.type === "transfer" || t?.type === "card_payment";

/**
 * The category a filed decision puts its payee in: the option the decision
 * model chose (`payeeDecisionRequest`'s keys) or, for the import model's
 * batches, the option named. Undefined when it files nothing.
 */
export function decisionRef(payee: PayeeToFile, decision: PayeeDecision, options: readonly FilingOption[]): string | undefined {
  if (decision.outcome !== "filed" || !decision.category) return undefined;
  const ref = payeeDecisionRequest(payee, options)?.refs.get(decision.category);
  if (ref) return ref;
  const named = options.filter((o) => o.name === decision.category && (o.group === "income") === payee.moneyIn);
  return named.length === 1 ? named[0].ref : undefined;
}

/**
 * Where every row stands under `base`, with what is happening now: the
 * decision model's run and the questions the importer is waiting on.
 * `refs` caches `decisionRef` by payee key across calls on one base.
 */
export function importBoard(base: BoardBase, live: BoardLive = {}, refs: Map<string, string | null> = new Map()): Board {
  const { run } = live;
  const asked = new Set(live.asked ?? []);
  const toFile = run && !run.done ? base.toFile.slice(0, run.total) : [];
  const inRun = new Map(toFile.map((p) => [p.key, p]));
  const payeeOfKey = new Map(base.toFile.map((p) => [p.key, p]));
  const decidingKeys = new Set<string>();
  if (run && !run.done) {
    const byName = new Map<string, string>();
    for (const p of toFile) if (!byName.has(p.payee)) byName.set(p.payee, p.key);
    for (const name of run.deciding) {
      const key = byName.get(name);
      if (key) decidingKeys.add(key);
    }
  }
  const refOf = (key: string, decision: PayeeDecision): string | undefined => {
    // Once the agent stores a decision as a payee rule, the payee leaves the catch-all's list: the decision itself says
    // what the options depend on (money in or out).
    const payee: PayeeToFile = payeeOfKey.get(key) ?? { key, payee: decision.payee, examples: [], rows: decision.rows, moneyIn: decision.moneyIn };
    const cacheKey = `${key}\u0000${decision.outcome}\u0000${decision.category ?? ""}`;
    if (!refs.has(cacheKey)) refs.set(cacheKey, decisionRef(payee, decision, base.options) ?? null);
    return refs.get(cacheKey) ?? undefined;
  };

  const counts: BoardCounts = {
    total: base.items.length,
    settled: 0,
    classified: 0,
    byEngine: 0,
    duplicates: 0,
    excluded: 0,
    failed: 0,
    waiting: 0,
    asked: 0,
    queued: 0,
    deciding: 0,
    transfers: 0,
    refunds: 0,
    payees: new Set(base.items.map((i) => i.key).filter(Boolean)).size,
    sources: base.sources.length,
    settledSources: base.sources.filter((label) => !base.items.some((i) => i.label === label && i.cause === "unsettled-account")).length,
  };
  const buckets = new Map<string, BoardBucket>();
  const bucket = (key: string) => {
    let b = buckets.get(key);
    if (!b) {
      b = { key, kind: isLane(key) ? "lane" : "category", rows: 0, moneyIn: 0, moneyOut: 0, refunds: 0, byEngine: 0, unsure: 0 };
      buckets.set(key, b);
    }
    return b;
  };

  const rows: BoardRow[] = base.items.map((item): BoardRow => {
    const t = item.transaction;
    // A row waits on the user when a form mentions it, or when it is unsettled while the importer waits on them.
    if (asked.has(item.row) || (live.waitingOnUser && isUnsettled(item))) {
      counts.asked += 1;
      return { row: item.row, phase: "asked" };
    }
    if (isUnsettled(item)) {
      counts.waiting += 1;
      return { row: item.row, phase: "waiting" };
    }
    // Rows the run's payees cover: the catch-all only filed them, and the decision model is deciding them now.
    const runDecision = run?.decided[item.key];
    const known = runDecision ?? live.decisions?.[item.key];
    if (item.status === "new" && item.categoryFrom === "fallback" && inRun.has(item.key) && !runDecision) {
      if (decidingKeys.has(item.key)) {
        counts.deciding += 1;
        return { row: item.row, phase: "deciding" };
      }
      counts.queued += 1;
      return { row: item.row, phase: "queued" };
    }

    let key: string;
    let decision: PayeeDecision | undefined;
    let byEngine = false;
    if (item.status === "failed") key = LANES.failed;
    else if (item.status === "duplicate") key = LANES.duplicate;
    else if (item.status !== "new" || !t) key = LANES.excluded;
    else {
      key = t.categoryId;
      // What the decision model said about this payee, while the row's category rests on it.
      const d = known;
      if (d && (item.categoryFrom === "fallback" || item.categoryFrom === "payee")) {
        const ref = refOf(item.key, d);
        if (ref && item.categoryFrom === "fallback" && run?.keeps && runDecision) {
          // Landed, and the stored plan hasn't caught up yet: the decision files it.
          key = ref;
          decision = d;
          byEngine = true;
        } else if (ref && ref === t.categoryId) {
          decision = d;
          byEngine = true;
        } else if (!ref && item.categoryFrom === "fallback") decision = d;
      }
    }

    counts.settled += 1;
    const b = bucket(key);
    b.rows += 1;
    const amount = t?.amount ?? item.amount ?? 0;
    if (amount > 0) b.moneyIn += amount;
    else b.moneyOut += amount;
    if (key === LANES.failed) counts.failed += 1;
    else if (key === LANES.duplicate) counts.duplicates += 1;
    else if (key === LANES.excluded) counts.excluded += 1;
    else {
      counts.classified += 1;
      if (isTransfer(t)) counts.transfers += 1;
      if (t?.type === "refund") {
        counts.refunds += 1;
        b.refunds += 1;
      }
      if (byEngine) {
        counts.byEngine += 1;
        b.byEngine += 1;
      } else if (decision) b.unsure += 1;
    }
    return { row: item.row, phase: "settled", bucket: key, ...(decision && { decision }), ...(byEngine && { byEngine }) };
  });

  for (const b of buckets.values()) {
    b.moneyIn = round(b.moneyIn);
    b.moneyOut = round(b.moneyOut);
  }
  const order = (b: BoardBucket) => (b.kind === "lane" ? 1 : 0);
  return {
    rows,
    buckets: [...buckets.values()].sort((a, b) => order(a) - order(b) || b.rows - a.rows || a.key.localeCompare(b.key)),
    counts,
  };
}

/* ───────────── What changed ───────────── */

/** A change between two boards, for an activity log. Codes, not copy: clients word them. */
export type BoardChange =
  /** Rows newly filed in a category. */
  | { kind: "filed"; bucket: string; rows: number; byEngine: boolean }
  | { kind: "duplicates"; rows: number }
  | { kind: "transfers"; rows: number }
  | { kind: "refunds"; rows: number }
  | { kind: "left-out"; rows: number }
  | { kind: "unreadable"; rows: number }
  /** Rows in `watch` (the ones the user was asked about) that now have their outcome. */
  | { kind: "resolved"; rows: number };

/**
 * What changed from `prev` to `next`, largest first. `watch` names rows the
 * user was asked about, so their settling reads as resolved.
 */
export function boardChanges(prev: Board, next: Board, base: BoardBase, watch: ReadonlySet<number> = new Set()): BoardChange[] {
  const before = new Map(prev.rows.map((r) => [r.row, r]));
  const items = new Map(base.items.map((i) => [i.row, i]));
  const filed = new Map<string, { rows: number; byEngine: number }>();
  let duplicates = 0;
  let transfers = 0;
  let refunds = 0;
  let leftOut = 0;
  let unreadable = 0;
  let resolved = 0;
  for (const r of next.rows) {
    if (r.phase !== "settled" || !r.bucket) continue;
    const was = before.get(r.row);
    if (was?.phase === "settled" && was.bucket === r.bucket) continue;
    if (watch.has(r.row)) resolved += 1;
    if (r.bucket === LANES.duplicate) duplicates += 1;
    else if (r.bucket === LANES.excluded) leftOut += 1;
    else if (r.bucket === LANES.failed) unreadable += 1;
    else {
      const f = filed.get(r.bucket) ?? { rows: 0, byEngine: 0 };
      f.rows += 1;
      if (r.byEngine) f.byEngine += 1;
      filed.set(r.bucket, f);
      const t = items.get(r.row)?.transaction;
      const wasClassified = was?.phase === "settled" && was.bucket !== undefined && !isLane(was.bucket);
      if (!wasClassified && isTransfer(t)) transfers += 1;
      if (!wasClassified && t?.type === "refund") refunds += 1;
    }
  }
  const changes: BoardChange[] = [...filed.entries()]
    .sort((a, b) => b[1].rows - a[1].rows)
    .map(([bucket, f]) => ({ kind: "filed", bucket, rows: f.rows, byEngine: f.byEngine * 2 > f.rows }));
  if (duplicates) changes.push({ kind: "duplicates", rows: duplicates });
  if (transfers) changes.push({ kind: "transfers", rows: transfers });
  if (refunds) changes.push({ kind: "refunds", rows: refunds });
  if (leftOut) changes.push({ kind: "left-out", rows: leftOut });
  if (unreadable) changes.push({ kind: "unreadable", rows: unreadable });
  if (resolved) changes.push({ kind: "resolved", rows: resolved });
  return changes;
}

/** A change between two stored plans, for an activity log. */
export type PlanChange =
  /** The columns the plan reads changed. */
  | { kind: "layout" }
  | { kind: "source"; label: string; action: "existing" | "create" | "skip" | "unset"; id?: string; name?: string }
  | { kind: "tags"; count: number }
  | { kind: "payees"; count: number }
  | { kind: "transfer-rules"; count: number }
  | { kind: "new-categories"; names: string[] }
  /** The catch-all categories, by id or `new:<key>`. */
  | { kind: "fallback"; expense?: string; income?: string };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What the agent changed in the plan. */
export function planChanges(prev: ImportPlan, next: ImportPlan): PlanChange[] {
  const changes: PlanChange[] = [];
  if (!same(prev.layout, next.layout) || prev.defaultAccount !== next.defaultAccount) changes.push({ kind: "layout" });
  for (const [label, target] of Object.entries(next.accounts)) {
    if (same(prev.accounts[label], target)) continue;
    if (target.action === "existing") changes.push({ kind: "source", label, action: "existing", id: target.id });
    else if (target.action === "create") changes.push({ kind: "source", label, action: "create", name: target.name });
    else changes.push({ kind: "source", label, action: "skip" });
  }
  for (const label of Object.keys(prev.accounts)) if (!next.accounts[label]) changes.push({ kind: "source", label, action: "unset" });
  const added = (a: Record<string, string> | undefined, b: Record<string, string> | undefined) => Object.entries(b ?? {}).filter(([k, v]) => a?.[k] !== v).length;
  const tags = added(prev.tags, next.tags);
  if (tags) changes.push({ kind: "tags", count: tags });
  const payees = added(prev.payees, next.payees);
  if (payees) changes.push({ kind: "payees", count: payees });
  if (!same(prev.transfers ?? [], next.transfers ?? []) && next.transfers?.length) changes.push({ kind: "transfer-rules", count: next.transfers.length });
  const known = new Set((prev.newCategories ?? []).map((c) => c.key));
  const fresh = (next.newCategories ?? []).filter((c) => !known.has(c.key)).map((c) => c.name);
  if (fresh.length) changes.push({ kind: "new-categories", names: fresh });
  if (!same(prev.fallback ?? {}, next.fallback ?? {}) && (next.fallback?.expense || next.fallback?.income)) {
    changes.push({ kind: "fallback", ...(next.fallback.expense && { expense: next.fallback.expense }), ...(next.fallback.income && { income: next.fallback.income }) });
  }
  return changes;
}

/* ───────────── What a question is about ───────────── */

/** A source or tag a question names, and the rows that carry it. */
export interface Mention {
  term: string;
  kind: "source" | "tag";
  rows: number[];
}

const MIN_TERM = 3;
/** Letters and digits, Latin and Devanagari: no Unicode property escapes, which not every engine the core runs on has. */
const wordChar = /[A-Za-z0-9\u00C0-\u024F\u0900-\u097F]/;

function mentions(haystack: string, term: string): boolean {
  const h = haystack.toLowerCase();
  const t = term.toLowerCase();
  for (let at = h.indexOf(t); at >= 0; at = h.indexOf(t, at + 1)) {
    const before = at > 0 ? h[at - 1] : "";
    const after = h[at + t.length] ?? "";
    if (!(before && wordChar.test(before)) && !(after && wordChar.test(after))) return true;
  }
  return false;
}

/**
 * The sources and tags of the file that `text` names, with the rows that
 * carry each: what a question about “UPI Lite” or “#Money Transfer” is
 * about. Only whole names of at least three characters count, and never the
 * statement's own default label, so a mention is never a guess.
 */
export function mentionsIn(text: string, base: Pick<BoardBase, "items" | "defaultLabel">): Mention[] {
  if (!text.trim()) return [];
  const sources = new Map<string, number[]>();
  const tags = new Map<string, number[]>();
  for (const i of base.items) {
    if (i.label !== base.defaultLabel) sources.set(i.label, [...(sources.get(i.label) ?? []), i.row]);
    if (i.tag) tags.set(i.tag, [...(tags.get(i.tag) ?? []), i.row]);
  }
  const found: Mention[] = [];
  // Longest first, so “ICICI Bank - 61” wins over a shorter name inside it.
  const terms = [...[...sources].map(([term, rows]) => ({ term, rows, kind: "source" as const })), ...[...tags].map(([term, rows]) => ({ term, rows, kind: "tag" as const }))].sort(
    (a, b) => b.term.length - a.term.length,
  );
  let rest = text;
  for (const t of terms) {
    if (t.term.trim().length < MIN_TERM || !mentions(rest, t.term)) continue;
    found.push({ term: t.term, kind: t.kind, rows: t.rows });
    rest = rest.replace(new RegExp(t.term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
  }
  return found;
}

/** Rows that wait for the importer to settle them, grouped by what is missing: an account for a source, a category, or a transfer's other side. */
export interface UnsettledGroup {
  cause: ImportRowCause;
  /** The source label (accounts) or the tag (categories, transfers); empty when the rows share none. */
  label: string;
  rows: number[];
}

export function unsettledGroups(base: Pick<BoardBase, "items">): UnsettledGroup[] {
  const groups = new Map<string, UnsettledGroup>();
  for (const i of base.items) {
    if (!isUnsettled(i) || !i.cause) continue;
    const label = i.cause === "unsettled-account" ? i.label : (i.tag ?? "");
    const key = `${i.cause}\u0000${label}`;
    const g = groups.get(key) ?? { cause: i.cause, label, rows: [] };
    g.rows.push(i.row);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length);
}

/** Money in and out of some rows, as the file reads them. */
export function rowsTotal(base: Pick<BoardBase, "items">, rows: readonly number[]): { moneyIn: number; moneyOut: number } {
  const wanted = new Set(rows);
  let moneyIn = 0;
  let moneyOut = 0;
  for (const i of base.items) {
    if (!wanted.has(i.row)) continue;
    const a = i.transaction?.amount ?? i.amount ?? 0;
    if (a > 0) moneyIn += a;
    else moneyOut += a;
  }
  return { moneyIn: round(moneyIn), moneyOut: round(moneyOut) };
}

/* ───────────── The review ───────────── */

/** What an import adds, at a glance: the figures the review shows above its rows. */
export interface ImportReviewSummary {
  /** Rows read from the statement. */
  rows: number;
  /** Transactions it adds. */
  added: number;
  duplicates: number;
  /** Rows left out or unreadable. */
  leftOut: number;
  unreadable: number;
  /** Added transactions that move money between the user's own accounts. */
  transfers: number;
  refunds: number;
  /** Money in and out, transfers aside. */
  moneyIn: number;
  moneyOut: number;
  firstDate?: ISODate;
  lastDate?: ISODate;
  /** Each category's added rows and money, transfers aside, the most money out first. */
  categories: { id: string; rows: number; moneyIn: number; moneyOut: number }[];
  /** Each account's added rows and what they move its balance by, the busiest first. */
  accounts: { id: string; rows: number; net: number }[];
}

/** The review's figures for `preview` (`planImport` with the plan the commit would send). */
export function importReviewSummary(preview: ImportPreview): ImportReviewSummary {
  const added = preview.records.transactions;
  const categories = new Map<string, { id: string; rows: number; moneyIn: number; moneyOut: number }>();
  const accounts = new Map<string, { id: string; rows: number; net: number }>();
  let moneyIn = 0;
  let moneyOut = 0;
  let transfers = 0;
  let refunds = 0;
  for (const t of added) {
    const a = accounts.get(t.accountId) ?? { id: t.accountId, rows: 0, net: 0 };
    a.rows += 1;
    a.net += t.amount;
    accounts.set(t.accountId, a);
    if (t.type === "refund") refunds += 1;
    if (isTransfer(t)) {
      transfers += 1;
      continue;
    }
    const c = categories.get(t.categoryId) ?? { id: t.categoryId, rows: 0, moneyIn: 0, moneyOut: 0 };
    c.rows += 1;
    if (t.amount > 0) {
      c.moneyIn += t.amount;
      moneyIn += t.amount;
    } else {
      c.moneyOut += t.amount;
      moneyOut += t.amount;
    }
    categories.set(t.categoryId, c);
  }
  const dates = added.map((t) => t.date).sort();
  let duplicates = 0;
  let leftOut = 0;
  let unreadable = 0;
  for (const r of preview.rows) {
    if (r.status === "duplicate") duplicates += 1;
    else if (r.status === "skipped") leftOut += 1;
    else if (r.status === "failed") {
      leftOut += 1;
      unreadable += 1;
    }
  }
  return {
    rows: preview.rows.length,
    added: added.length,
    duplicates,
    leftOut,
    unreadable,
    transfers,
    refunds,
    moneyIn: round(moneyIn),
    moneyOut: round(moneyOut),
    ...(dates.length && { firstDate: dates[0], lastDate: dates[dates.length - 1] }),
    categories: [...categories.values()]
      .map((c) => ({ ...c, moneyIn: round(c.moneyIn), moneyOut: round(c.moneyOut) }))
      .sort((a, b) => a.moneyOut - b.moneyOut || b.rows - a.rows),
    accounts: [...accounts.values()].map((a) => ({ ...a, net: round(a.net) })).sort((a, b) => b.rows - a.rows),
  };
}

/**
 * The user's own change to one row (`ImportPlan.rows`), merged into
 * `overrides`; `null` drops the row's change. A change that changes nothing
 * is dropped.
 */
export function withRowOverride(overrides: Readonly<Record<string, RowOverride>>, row: number, change: RowOverride | null): Record<string, RowOverride> {
  const next = { ...overrides };
  const merged = change && { ...overrides[String(row)], ...change };
  if (!merged || (merged.skip === undefined && merged.categoryId === undefined)) delete next[String(row)];
  else next[String(row)] = merged;
  return next;
}

/**
 * Including or leaving out a row: a row to add is left out, a duplicate comes
 * back, and a row the user left out comes back. Undefined for a row that
 * can't be either (unreadable, or left out by the plan).
 */
export function rowToggle(status: ImportRowStatus, current: RowOverride | undefined): RowOverride | undefined {
  if (status === "new") return { skip: true };
  if (status === "duplicate") return { skip: false };
  if (current?.skip) return { ...current, skip: undefined };
  return undefined;
}
