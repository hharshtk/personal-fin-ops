import type { ChatStatus } from "ai";
import {
  boardBase,
  boardChanges,
  importBoard,
  isLane,
  mentionsIn,
  planChanges,
  type Board,
  type BoardBase,
  type BoardChange,
  type BoardPhase,
  type EngineRun,
  type Mention,
  type PlanChange,
} from "@myfinancespace/core/import-progress";
import {
  planImport,
  type CategorisePayeesResult,
  type FilingTally,
  type ImportAnswers,
  type ImportDetail,
  type ImportFile,
  type ImportNewAccount,
  type ImportPlan,
  type ImportQuestions,
  type PayeeDecision,
  type RowOverride,
} from "@myfinancespace/core/imports";
import type { ISODate } from "@myfinancespace/core/types";
import type { WorkspaceData } from "@myfinancespace/core/workspace";
import { START_MESSAGE, type ImportMessage } from "../client";

/**
 * The import's processing state, for the live board: what the import agent
 * and the decision model have really done, read from the agent's message
 * stream, the plan it stores (`data-plan`), and the user's records. It holds
 * no animation: the motion store (`motion.ts`) follows it and never feeds
 * back into it.
 *
 * Plain TypeScript, so React reads it through `useSyncExternalStore` and
 * each component subscribes to one slice. A slice is replaced only when it
 * changes, and the board is worked out again only when what it rests on
 * changes, so a streamed token costs next to nothing.
 */

type Part = ImportMessage["parts"][number];
type EnginePart = Extract<Part, { type: "tool-categorisePayees" }>;
type AskPart = Extract<Part, { type: "tool-askUser"; state: "input-available" }>;
type AccountPart = Extract<Part, { type: "tool-createAccount"; state: "input-available" }>;
type ProposalPart = Extract<Part, { type: "tool-proposeImport"; state: "input-available" }>;
type AnsweredPart = Extract<Part, { type: "tool-askUser"; state: "output-available" }>;
const preliminary = (p: EnginePart) => p.state === "output-available" && p.preliminary === true;
type TextPart = Extract<Part, { type: "text" }>;

export type PlanField = "layout" | "defaultAccount" | "accounts" | "tags" | "payees" | "transfers" | "fallback" | "newCategories" | "removeCategories" | "method";

/** What the agent is doing now, from the part it is streaming. Codes; the panel words them. */
export type AgentActivity =
  | { code: "starting" }
  | { code: "analysing" }
  | { code: "planning"; fields: PlanField[] }
  | { code: "delegating" }
  | { code: "asking" }
  | { code: "account" }
  | { code: "reviewing" }
  | { code: "writing" }
  | { code: "waiting-user" }
  | { code: "review-ready" }
  | { code: "stopped"; message: string }
  | { code: "idle" };

export type MilestoneCode = "structure" | "accounts" | "categories" | "input" | "review";
export interface Milestone {
  code: MilestoneCode;
  state: "done" | "active" | "todo" | "skipped";
  done?: number;
  of?: number;
}

export interface AgentView {
  model: string;
  busy: boolean;
  activity: AgentActivity;
  milestones: Milestone[];
  /** The agent's latest words to the user (never its reasoning). */
  note?: string;
  /** When the agent started what it is doing now. */
  since: number;
}

export interface EngineView {
  /** `standby` before the agent hands it payees. */
  status: "standby" | "starting" | "running" | "done" | "stopped";
  /** `decision`: the decision model, one payee per request; `model`: the agent model in batches, when the decision model gave out. */
  kind: "decision" | "model";
  /** The model filing now. */
  model: string;
  total: number;
  done: number;
  /** Payees on their way, with their rows. */
  deciding: { name: string; rows: number; amount: number }[];
  /** The latest decisions, newest last. */
  latest: PayeeDecision[];
  /** The run's decisions by payee name, as the progress names payees. */
  byName: Record<string, PayeeDecision>;
  filed: number;
  unsure: number;
  tallies: FilingTally[];
  message?: string;
  /** Most payees seen on their way at once. */
  parallel: number;
  runId?: string;
}

export interface QuestionScope {
  id: string;
  mentions: Mention[];
  rows: number[];
}

export interface FormsView {
  questions?: { toolCallId: string; input: ImportQuestions; scopes: QuestionScope[] };
  accounts: { toolCallId: string; input: ImportNewAccount; rows: number[] }[];
  proposal?: { toolCallId: string; summary: string };
  /** The importer is waiting on the user's answer to a question or an account. */
  waiting: boolean;
  /** The answers the user sent last, while nothing has been asked since: the agent is applying them. */
  answered?: { toolCallId: string; input: ImportQuestions; output: Extract<ImportAnswers, { status: "answered" }> };
}

export type FeedTone = "info" | "done" | "input" | "warn" | "agent" | "you" | "engine";
export interface FeedEntry {
  id: number;
  at: number;
  tone: FeedTone;
  text: string;
  /** Lines of one group within a few seconds of each other merge, so a stream of decisions reads as one line. */
  group?: string;
  count?: number;
  format?: (count: number) => string;
}
type FeedLine = Omit<FeedEntry, "id" | "at">;

export interface ClockView {
  /** Time the importer spent working before `runningSince`. */
  workedMs: number;
  runningSince?: number;
  /** Settled rows over time while it works, for its speed. */
  samples: { t: number; settled: number }[];
}

export interface ProcessSnapshot {
  file: ImportFile;
  plan: ImportPlan;
  base: BoardBase;
  board: Board;
  agent: AgentView;
  engine: EngineView;
  forms: FormsView;
  feed: FeedEntry[];
  clock: ClockView;
  /** Rows the user was asked about, at any point in this visit. */
  asked: ReadonlySet<number>;
  /** Of those, rows that have their outcome now. */
  resolvedByYou: number;
}

export interface ProcessInit {
  detail: ImportDetail;
  records: WorkspaceData;
  today: ISODate;
  overrides: Record<string, RowOverride>;
  agentModel: string;
  decisionModel: string;
  /** The conversation the page opened with: it is history, not news. */
  messages: ImportMessage[];
  now?: () => number;
}

const FEED_LIMIT = 250;
const MERGE_MS = 6_000;
const SAMPLE_LIMIT = 120;

const count = (n: number) => n.toLocaleString("en-IN");
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const busyStatus = (s: ChatStatus) => s === "submitted" || s === "streaming";
const sameJson = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function toolParts(messages: readonly ImportMessage[]): Part[] {
  return messages.flatMap((m) => (m.role === "assistant" ? m.parts.filter((p) => p.type.startsWith("tool-")) : []));
}

/** Where a row sits on the board: the incoming queue, the engine, the questions, or a bucket. */
export function placeOf(phase: BoardPhase, bucket: string | undefined): string {
  if (phase === "waiting") return "incoming";
  if (phase === "asked") return "asked";
  if (phase === "queued" || phase === "deciding") return "engine";
  return bucket ? (isLane(bucket) ? bucket : `bucket:${bucket}`) : "incoming";
}

export class ImportProcess {
  private listeners = new Set<() => void>();
  private boardListeners = new Set<(prev: Board, next: Board, base: BoardBase) => void>();
  private now: () => number;

  private importId: string;
  private file: ImportFile;
  private plan: ImportPlan;
  private records: WorkspaceData;
  private today: ISODate;
  private overrides: Record<string, RowOverride>;
  private agentModel: string;
  private decisionModel: string;

  private messages: ImportMessage[] = [];
  private status: ChatStatus = "ready";
  private error: string | undefined;

  /** Each run's decisions, by tool call, by payee key; merged as outputs arrive. */
  private runDecisions = new Map<string, Record<string, PayeeDecision>>();
  private outputIds = new WeakMap<object, number>();
  private outputCount = 0;
  private parallel = 0;
  private refs = new Map<string, string | null>();
  /** Parts already in the feed, by `toolCallId:what` or message id. */
  private reported = new Set<string>();
  private everAsked = new Set<number>();
  private feedId = 0;
  /** What the last board, engine and forms were worked out from. */
  private keys = { engine: "", board: "", forms: "" };
  private run: EngineRun | undefined;
  /** Whether the base has rows still without a category, worked out once per base. */
  private uncategorised = new WeakMap<BoardBase, boolean>();

  private snapshot: ProcessSnapshot;

  constructor(init: ProcessInit) {
    this.now = init.now ?? (() => Date.now());
    this.importId = init.detail.id;
    this.file = init.detail.file;
    this.plan = init.detail.plan;
    this.records = init.records;
    this.today = init.today;
    this.overrides = init.overrides;
    this.agentModel = init.agentModel;
    this.decisionModel = init.decisionModel;
    const base = this.buildBase();
    const board = importBoard(base, {}, this.refs);
    const created = Date.parse(init.detail.createdAt);
    this.snapshot = {
      file: this.file,
      plan: this.plan,
      base,
      board,
      agent: { model: this.agentModel, busy: false, activity: { code: "idle" }, milestones: [], since: this.now() },
      engine: this.standbyEngine(),
      forms: { accounts: [], waiting: false },
      feed: [
        {
          id: ++this.feedId,
          at: Number.isFinite(created) ? created : this.now(),
          tone: "info",
          text: `Statement read: ${plural(board.counts.total, "transaction")} detected${this.file.readByModel ? ", transcribed from a PDF or picture by AI" : ""}.`,
        },
      ],
      clock: { workedMs: 0, samples: [] },
      asked: new Set(),
      resolvedByYou: 0,
    };
    // The conversation the page opens with already happened: it is history, not news.
    this.markReported(init.messages);
    this.messages = init.messages;
    for (const part of toolParts(init.messages)) if (part.type === "tool-categorisePayees") this.mergeDecisions(part);
    this.rebuild(false);
    if (init.messages.length) {
      const c = this.snapshot.board.counts;
      this.report([{ tone: "info", text: `Picked up where you left off: ${count(c.settled)} of ${plural(c.total, "transaction")} settled.` }]);
    }
  }

  /* ───────────── React's side ───────────── */

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  /** Each change of the board, for the motion store: called before React renders it, so rows can still be measured where they were. */
  onBoard(listener: (prev: Board, next: Board, base: BoardBase) => void) {
    this.boardListeners.add(listener);
    return () => void this.boardListeners.delete(listener);
  }

  /* ───────────── Inputs ───────────── */

  setChat(messages: ImportMessage[], status: ChatStatus, error: string | undefined) {
    if (messages === this.messages && status === this.status && error === this.error) return;
    const wasBusy = busyStatus(this.status);
    const isBusy = busyStatus(status);
    this.messages = messages;
    this.status = status;
    this.error = error;

    // The clock runs while the importer works.
    const now = this.now();
    const clock = this.snapshot.clock;
    // Starting work also notes where the rows stand, the baseline its speed is measured from.
    if (isBusy && !wasBusy) this.snapshot = { ...this.snapshot, clock: { ...clock, runningSince: now, samples: [...clock.samples, { t: now, settled: this.snapshot.board.counts.settled }].slice(-SAMPLE_LIMIT) } };
    else if (!isBusy && wasBusy && clock.runningSince !== undefined) this.snapshot = { ...this.snapshot, clock: { ...clock, workedMs: clock.workedMs + (now - clock.runningSince), runningSince: undefined } };

    for (const part of toolParts(messages)) if (part.type === "tool-categorisePayees") this.mergeDecisions(part);
    this.reportMessages(messages);
    if (!isBusy && wasBusy && error) this.report([{ tone: "warn", text: `The importer stopped: ${clip(error, 160)}` }]);
    this.rebuild(false);
  }

  /** The plan as the agent stored it (`data-plan`), or as the server returned it. */
  setPlan(plan: ImportPlan) {
    if (plan === this.plan) return;
    const prev = this.plan;
    this.plan = plan;
    for (const change of planChanges(prev, plan)) this.reportPlan(change);
    this.rebuild(true);
  }

  /** The import as the server returned it, to catch up after a dropped stream, or for the review. */
  setDetail(detail: ImportDetail) {
    if (!sameJson(detail.plan, this.plan)) this.setPlan(detail.plan);
  }

  setRecords(records: WorkspaceData, today: ISODate) {
    if (records === this.records && today === this.today) return;
    this.records = records;
    this.today = today;
    this.rebuild(true);
  }

  /** The user's own changes to single rows (left out, recategorised), which the commit sends with the plan. */
  setOverrides(overrides: Record<string, RowOverride>) {
    if (overrides === this.overrides) return;
    this.overrides = overrides;
    this.rebuild(true);
  }

  setModels(agentModel: string, decisionModel: string) {
    if (agentModel === this.agentModel && decisionModel === this.decisionModel) return;
    this.agentModel = agentModel;
    this.decisionModel = decisionModel;
    this.keys.engine = "";
    this.rebuild(false);
  }

  /** A line in the activity feed from the page itself, such as a commit. */
  log(tone: FeedTone, text: string) {
    this.report([{ tone, text }]);
    this.emit();
  }

  /** The plan with the user's row changes, as the review and the commit use it. */
  effectivePlan(): ImportPlan {
    return { ...this.plan, rows: this.overrides };
  }

  /* ───────────── Working it out ───────────── */

  private buildBase(): BoardBase {
    const plan = this.effectivePlan();
    const preview = planImport(this.records, this.file, plan, { today: this.today, importId: this.importId });
    this.refs = new Map();
    return boardBase(this.records, this.file, plan, preview);
  }

  private outputId(output: object): number {
    let id = this.outputIds.get(output);
    if (id === undefined) {
      id = ++this.outputCount;
      this.outputIds.set(output, id);
    }
    return id;
  }

  private mergeDecisions(part: EnginePart) {
    if (part.state !== "output-available") return;
    const output = part.output as CategorisePayeesResult;
    if (this.outputIds.has(output)) return;
    this.outputId(output);
    const decided = { ...this.runDecisions.get(part.toolCallId) };
    for (const d of output.decisions ?? []) decided[d.key] = d;
    this.runDecisions.set(part.toolCallId, decided);
    this.parallel = Math.max(this.parallel, output.progress?.deciding.length ?? 0);
  }

  private rebuild(rebase: boolean) {
    const prev = this.snapshot;
    const base = rebase ? this.buildBase() : prev.base;
    const busy = busyStatus(this.status);
    const last = this.messages.at(-1);
    const tools = toolParts(this.messages);

    /* The decision model's run */
    const runPart = tools.findLast((p): p is EnginePart => p.type === "tool-categorisePayees");
    const output = runPart?.state === "output-available" ? (runPart.output as CategorisePayeesResult) : undefined;
    const inLast = Boolean(runPart && last?.role === "assistant" && last.parts.some((p) => "toolCallId" in p && p.toolCallId === runPart.toolCallId));
    const engineKey = runPart ? `${runPart.toolCallId}:${runPart.state}:${output ? this.outputId(output) : 0}:${preliminary(runPart)}:${busy}:${inLast}:${this.agentModel}:${this.decisionModel}` : `none:${this.decisionModel}`;
    let engine = prev.engine;
    if (engineKey !== this.keys.engine || rebase) {
      this.keys.engine = engineKey;
      ({ engine, run: this.run } = this.engineOf(runPart, output, busy, inLast, base));
    }

    /* The forms the importer waits on */
    const askPart = tools.findLast((p): p is AskPart => p.type === "tool-askUser" && p.state === "input-available");
    const accountParts = tools.filter((p): p is AccountPart => p.type === "tool-createAccount" && p.state === "input-available");
    const proposalPart = tools.findLast((p): p is ProposalPart => p.type === "tool-proposeImport" && p.state === "input-available");
    const waiting = !busy && (Boolean(askPart) || accountParts.length > 0);
    const lastForm = tools.findLast((p) => p.type === "tool-askUser" || p.type === "tool-createAccount" || p.type === "tool-proposeImport");
    const answeredPart = lastForm?.type === "tool-askUser" && lastForm.state === "output-available" && lastForm.output.status === "answered" ? (lastForm as AnsweredPart) : undefined;
    const formsKey = `${askPart?.toolCallId}|${accountParts.map((p) => p.toolCallId).join(",")}|${proposalPart?.toolCallId}|${waiting}|${answeredPart?.toolCallId}`;
    let forms = prev.forms;
    if (formsKey !== this.keys.forms || rebase) {
      this.keys.forms = formsKey;
      const scopes: QuestionScope[] = (askPart?.input.questions ?? []).map((q) => {
        const text = [q.question, q.detail ?? "", ...(q.options ?? []).flatMap((o) => [o.label, o.detail ?? ""])].join(" \n ");
        const found = mentionsIn(text, base);
        return { id: q.id, mentions: found, rows: [...new Set(found.flatMap((m) => m.rows))].sort((a, b) => a - b) };
      });
      forms = {
        ...(askPart && { questions: { toolCallId: askPart.toolCallId, input: askPart.input, scopes } }),
        accounts: accountParts.map((p) => ({ toolCallId: p.toolCallId, input: p.input, rows: base.items.filter((i) => i.label === p.input.label).map((i) => i.row) })),
        ...(proposalPart && { proposal: { toolCallId: proposalPart.toolCallId, summary: proposalPart.input.summary } }),
        waiting,
        ...(answeredPart?.output.status === "answered" && { answered: { toolCallId: answeredPart.toolCallId, input: answeredPart.input, output: answeredPart.output } }),
      };
      if (sameJson(prev.forms, forms)) forms = prev.forms;
    }

    /* The board */
    let board = prev.board;
    const boardKey = `${engineKey}|${formsKey}`;
    if (rebase || boardKey !== this.keys.board) {
      this.keys.board = boardKey;
      const asked = forms.waiting ? [...new Set([...(forms.questions?.scopes ?? []).flatMap((s) => s.rows), ...forms.accounts.flatMap((a) => a.rows)])] : [];
      const decisions: Record<string, PayeeDecision> = {};
      for (const d of this.runDecisions.values()) Object.assign(decisions, d);
      const next = importBoard(base, { run: this.run, decisions, asked, waitingOnUser: forms.waiting }, this.refs);
      if (rebase || !sameBoard(prev.board, next)) board = next;
      if (forms.waiting) for (const r of board.rows) if (r.phase === "asked") this.everAsked.add(r.row);
    }
    const boardChanged = board !== prev.board;

    /* The agent */
    let agent: AgentView = { ...this.agentView(tools, board, base, engine, forms, busy), since: prev.agent.since };
    if (!sameJson(prev.agent.activity, agent.activity) || prev.agent.busy !== agent.busy) agent.since = this.now();
    if (sameJson(prev.agent, agent)) agent = prev.agent;

    /* What changed, for the feed and the clock */
    let { feed, clock, resolvedByYou, asked } = prev;
    if (boardChanged) {
      feed = this.pushFeed(feed, this.describeChanges(boardChanges(prev.board, board, base, this.everAsked), base));
      if (busy) clock = { ...clock, samples: [...clock.samples, { t: this.now(), settled: board.counts.settled }].slice(-SAMPLE_LIMIT) };
      resolvedByYou = board.rows.reduce((n, r) => (r.phase === "settled" && this.everAsked.has(r.row) ? n + 1 : n), 0);
    }
    if (this.everAsked.size !== asked.size) asked = new Set(this.everAsked);

    const next: ProcessSnapshot = { file: this.file, plan: this.plan, base, board, agent, engine, forms, feed, clock, asked, resolvedByYou };
    if ((Object.keys(next) as (keyof ProcessSnapshot)[]).every((k) => next[k] === prev[k])) return;
    this.snapshot = next;
    if (boardChanged) for (const listener of this.boardListeners) listener(prev.board, board, base);
    this.emit();
  }

  private engineOf(runPart: EnginePart | undefined, output: CategorisePayeesResult | undefined, busy: boolean, inLast: boolean, base: BoardBase): { engine: EngineView; run?: EngineRun } {
    if (!runPart) return { engine: this.standbyEngine() };
    const done = Boolean(output && !preliminary(runPart));
    const live = !done && busy && inLast && runPart.state !== "output-error";
    const decided = this.runDecisions.get(runPart.toolCallId) ?? {};
    const total = output?.progress?.total ?? (done ? (output?.decisions?.length ?? 0) : 0);
    const deciding = live ? (output?.progress?.deciding ?? []) : [];
    const run: EngineRun | undefined = output ? { total, deciding, decided, done: !live, keeps: live || done } : undefined;
    const payees = new Map(base.toFile.map((p) => [p.payee, p]));
    const amounts = new Map<string, number>();
    for (const i of base.items) if (i.status === "new" && i.transaction) amounts.set(i.key, (amounts.get(i.key) ?? 0) + i.transaction.amount);
    const byName: Record<string, PayeeDecision> = {};
    for (const d of Object.values(decided)) byName[d.payee] = d;
    const status: EngineView["status"] = done ? "done" : live ? (output ? "running" : "starting") : busy && inLast && runPart.state !== "output-error" ? "starting" : "stopped";
    return {
      run,
      engine: {
        status,
        kind: output?.engine ?? "decision",
        model: output?.engine === "model" ? this.agentModel : (output?.decider ?? this.decisionModel),
        total,
        done: output?.progress?.done ?? Object.keys(decided).length,
        deciding: deciding.map((name) => {
          const p = payees.get(name);
          return { name, rows: p?.rows ?? 0, amount: p ? (amounts.get(p.key) ?? 0) : 0 };
        }),
        latest: done ? [] : (output?.decisions ?? []).slice(-8),
        byName,
        filed: output?.filed ?? 0,
        unsure: output?.unsure ?? 0,
        tallies: output?.tallies ?? [],
        ...(output?.message && { message: output.message }),
        parallel: this.parallel,
        runId: runPart.toolCallId,
      },
    };
  }

  private standbyEngine(): EngineView {
    return { status: "standby", kind: "decision", model: this.decisionModel, total: 0, done: 0, deciding: [], latest: [], byName: {}, filed: 0, unsure: 0, tallies: [], parallel: this.parallel };
  }

  private agentView(tools: Part[], board: Board, base: BoardBase, engine: EngineView, forms: FormsView, busy: boolean): Omit<AgentView, "since"> {
    const planned = tools.some((p) => p.type === "tool-updatePlan" && p.state === "output-available" && p.output.ok) || Object.keys(this.plan.accounts).length > 0;
    const c = board.counts;
    const accountsSettled = c.sources > 0 && c.settledSources === c.sources;
    let uncategorised = this.uncategorised.get(base);
    if (uncategorised === undefined) {
      uncategorised = base.items.some((i) => i.cause === "no-category" || i.cause === "one-sided-transfer");
      this.uncategorised.set(base, uncategorised);
    }
    const engineBusy = engine.status === "running" || engine.status === "starting";
    const everAsked = tools.some((p) => p.type === "tool-askUser" || p.type === "tool-createAccount");
    const formsOpen = Boolean(forms.questions) || forms.accounts.length > 0;
    const ready = Boolean(forms.proposal);
    const milestones: Milestone[] = [
      { code: "structure", state: planned ? "done" : busy ? "active" : "todo" },
      { code: "accounts", state: accountsSettled && planned ? "done" : planned ? "active" : "todo", done: c.settledSources, of: c.sources },
      { code: "categories", state: planned && accountsSettled && !uncategorised && !engineBusy && c.classified > 0 ? "done" : planned ? "active" : "todo", done: c.settled, of: c.total },
      { code: "input", state: formsOpen ? "active" : everAsked ? "done" : ready ? "skipped" : "todo" },
      { code: "review", state: ready ? "done" : "todo" },
    ];

    const last = this.messages.at(-1);
    let activity: AgentActivity = { code: "idle" };
    if (busy) {
      activity = { code: this.status === "submitted" || last?.role !== "assistant" ? "starting" : "analysing" };
      const current = last?.role === "assistant" ? last.parts.findLast((p) => p.type !== "step-start") : undefined;
      if (current?.type === "tool-updatePlan" && (current.state === "input-streaming" || current.state === "input-available")) {
        const input = (current.input ?? {}) as Record<string, unknown>;
        activity = { code: "planning", fields: (Object.keys(input) as PlanField[]).filter((k) => input[k] !== null && input[k] !== undefined) };
      } else if (current?.type === "tool-categorisePayees" && (current.state !== "output-available" || preliminary(current))) activity = { code: "delegating" };
      else if (current?.type === "tool-askUser" && current.state === "input-streaming") activity = { code: "asking" };
      else if (current?.type === "tool-createAccount" && current.state === "input-streaming") activity = { code: "account" };
      else if (current?.type === "tool-proposeImport" && current.state === "input-streaming") activity = { code: "reviewing" };
      else if (current?.type === "text" && current.state === "streaming") activity = { code: "writing" };
    } else if (this.error) activity = { code: "stopped", message: this.error };
    else if (ready) activity = { code: "review-ready" };
    else if (formsOpen) activity = { code: "waiting-user" };

    const note = this.messages
      .flatMap((m) => (m.role === "assistant" ? m.parts : []))
      .findLast((p): p is TextPart => p.type === "text" && p.text.trim().length > 0 && p.state !== "streaming");
    return { model: this.agentModel, busy, activity, milestones, ...(note && { note: clip(note.text.trim(), 400) }) };
  }

  /* ───────────── The activity feed ───────────── */

  private categoryName(id: string | undefined): string {
    if (!id) return "a category";
    return this.snapshot.base.categories[id]?.name ?? this.records.categories.find((c) => c.id === id)?.name ?? "a new category";
  }

  private accountName(id: string | undefined): string {
    const a = this.records.cashAccounts.find((x) => x.id === id) ?? this.records.cards.find((x) => x.id === id);
    if (!a) return "one of your accounts";
    return a.mask ? `${a.name} ••${a.mask}` : a.name;
  }

  private reportPlan(change: PlanChange) {
    const label = "label" in change ? `“${clip(change.label, 40)}”` : "";
    switch (change.kind) {
      case "layout":
        return this.report([{ tone: "info", text: "Statement structure mapped: which columns hold the date, the description and the amount." }]);
      case "source":
        if (change.action === "existing") return this.report([{ tone: "done", text: `${label} identified as ${this.accountName(change.id)}.` }]);
        if (change.action === "create") return this.report([{ tone: "info", text: `${label} will be a new account${change.name ? `, ${clip(change.name, 40)}` : ""}.` }]);
        if (change.action === "skip") return this.report([{ tone: "info", text: `Rows from ${label} left out.` }]);
        return this.report([{ tone: "warn", text: `${label} needs settling again.` }]);
      case "tags":
        return this.report([{ tone: "info", text: `${plural(change.count, "tag")} from the statement mapped to your categories.` }]);
      case "transfer-rules":
        return this.report([{ tone: "info", text: `${plural(change.count, "rule")} set for moves between your own accounts.` }]);
      case "new-categories":
        return this.report([{ tone: "info", text: `New ${change.names.length === 1 ? "category" : "categories"}: ${clip(change.names.join(", "), 120)}.` }]);
      case "fallback": {
        const which = [change.expense && this.categoryName(change.expense), change.income && `${this.categoryName(change.income)} for money in`].filter(Boolean).join(", ");
        return this.report([{ tone: "info", text: `Catch-all for whatever nothing else files: ${which}.` }]);
      }
      default:
        return undefined;
    }
  }

  private describeChanges(changes: BoardChange[], base: BoardBase): FeedLine[] {
    const lines: FeedLine[] = [];
    const filed = changes.filter((c): c is Extract<BoardChange, { kind: "filed" }> => c.kind === "filed");
    // The plan's catch-all only holds rows nothing else files yet: say so, rather than call them classified.
    const catchAll = new Set([this.plan.fallback?.expense, this.plan.fallback?.income].filter(Boolean));
    for (const f of filed.slice(0, 3)) {
      const name = base.categories[f.bucket]?.name ?? "a category";
      const parked = !f.byEngine && catchAll.has(f.bucket);
      const format = (n: number) =>
        parked ? `${plural(n, "transaction")} in ${name}, the catch-all, until something files them.` : `${plural(n, "transaction")} classified as ${name}${f.byEngine ? " by the Decision Engine" : ""}.`;
      lines.push({ tone: f.byEngine ? "engine" : "done", text: format(f.rows), group: `filed:${f.bucket}:${f.byEngine}`, count: f.rows, format });
    }
    if (filed.length > 3) {
      const rest = filed.slice(3).reduce((n, f) => n + f.rows, 0);
      lines.push({ tone: "done", text: `${plural(rest, "more transaction")} classified across ${plural(filed.length - 3, "other category", "other categories")}.` });
    }
    const merge = (tone: FeedTone, group: string, n: number, format: (n: number) => string) => lines.push({ tone, text: format(n), group, count: n, format });
    for (const c of changes) {
      if (c.kind === "duplicates") merge("info", "duplicates", c.rows, (n) => `${plural(n, "duplicate")} detected: already in your ledger, so left out.`);
      else if (c.kind === "transfers") merge("info", "transfers", c.rows, (n) => `${plural(n, "internal transfer")} identified.`);
      else if (c.kind === "refunds") merge("info", "refunds", c.rows, (n) => `${plural(n, "refund")} identified.`);
      else if (c.kind === "left-out") lines.push({ tone: "info", text: `${plural(c.rows, "transaction")} left out.` });
      else if (c.kind === "unreadable") lines.push({ tone: "warn", text: `${plural(c.rows, "row")} can’t be read with the layout as it stands.` });
      else if (c.kind === "resolved") merge("done", "resolved", c.rows, (n) => `${plural(n, "transaction")} resolved with your input.`);
    }
    return lines;
  }

  private markReported(messages: readonly ImportMessage[]) {
    for (const m of messages) {
      this.reported.add(`msg:${m.id}`);
      for (const p of m.parts) {
        if ("toolCallId" in p) for (const what of ["started", "done", "refused", "input-available", "output-available"]) this.reported.add(`${p.toolCallId}:${what}`);
        if (p.type === "text") this.reported.add(`${m.id}:text:${p.text.length}`);
      }
    }
  }

  private reportMessages(messages: readonly ImportMessage[]) {
    const lines: FeedLine[] = [];
    const once = (key: string) => (this.reported.has(key) ? false : (this.reported.add(key), true));
    for (const m of messages) {
      if (m.role === "user") {
        if (!once(`msg:${m.id}`)) continue;
        const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join("").trim();
        if (text && text !== START_MESSAGE) lines.push({ tone: "you", text: `You: “${clip(text, 160)}”` });
        continue;
      }
      for (const p of m.parts) {
        if (p.type === "text") {
          if (p.state === "done" && p.text.trim() && once(`${m.id}:text:${p.text.length}`)) lines.push({ tone: "agent", text: clip(p.text.trim(), 220) });
          continue;
        }
        switch (p.type) {
          case "tool-categorisePayees": {
            if (p.state !== "output-available") break;
            if (p.output.progress && once(`${p.toolCallId}:started`)) {
              const rows = this.snapshot.base.toFile.slice(0, p.output.progress.total).reduce((n, x) => n + x.rows, 0);
              const who = p.output.engine === "model" ? this.agentModel : (p.output.decider ?? this.decisionModel);
              lines.push({ tone: "engine", text: `Decision Engine (${who}) took ${plural(p.output.progress.total, "payee")}${rows ? `, ${plural(rows, "transaction")}` : ""}, to classify.` });
            }
            if (!p.preliminary && once(`${p.toolCallId}:done`)) {
              const total = p.output.filed + p.output.unsure;
              lines.push({
                tone: "engine",
                text: total ? `Decision Engine finished: filed ${count(p.output.filed)} of ${plural(total, "payee")}${p.output.unsure ? `; ${count(p.output.unsure)} stay with the catch-all` : ""}.` : (p.output.message ?? "No payees needed classifying."),
              });
              if (total && p.output.message) lines.push({ tone: "warn", text: clip(p.output.message, 220) });
            }
            break;
          }
          case "tool-updatePlan":
            if (p.state === "output-available" && !p.output.ok && once(`${p.toolCallId}:refused`)) lines.push({ tone: "warn", text: "A plan change didn’t fit the file; the agent is correcting it." });
            break;
          case "tool-askUser":
            if (p.state === "input-available" && once(`${p.toolCallId}:input-available`)) {
              const n = p.input.questions.length;
              lines.push({ tone: "input", text: `${n === 1 ? "A question needs" : `${n} questions need`} your input.` });
            } else if (p.state === "output-available" && once(`${p.toolCallId}:output-available`)) {
              lines.push({ tone: "you", text: p.output.status === "answered" ? "Clarification received." : "You answered in your own words." });
            }
            break;
          case "tool-createAccount":
            if (p.state === "input-available" && once(`${p.toolCallId}:input-available`)) lines.push({ tone: "input", text: `“${clip(p.input.label, 40)}” isn’t one of your accounts yet: add it, or leave its rows out.` });
            else if (p.state === "output-available" && once(`${p.toolCallId}:output-available`)) {
              const o = p.output;
              lines.push({ tone: "you", text: o.status === "created" ? `Added ${o.name}; rows from “${clip(p.input.label, 40)}” go there.` : o.status === "skipped" ? `Rows from “${clip(p.input.label, 40)}” left out.` : "You answered in your own words." });
            }
            break;
          case "tool-proposeImport":
            if (p.state === "input-available" && once(`${p.toolCallId}:input-available`)) lines.push({ tone: "done", text: "Classification complete. The review is ready; nothing is saved until you confirm it." });
            else if (p.state === "output-available" && once(`${p.toolCallId}:output-available`)) {
              const o = p.output;
              lines.push({
                tone: o.status === "imported" ? "done" : "you",
                text: o.status === "imported" ? `Imported ${plural(o.transactions, "transaction")} into your ledger.` : o.status === "changes-requested" ? `You asked for changes: “${clip(o.request, 140)}”` : o.status === "dismissed" ? "You set the review aside." : "You answered in your own words.",
              });
            }
            break;
          default:
            break;
        }
      }
    }
    this.report(lines);
  }

  private report(lines: FeedLine[]) {
    if (lines.length) this.snapshot = { ...this.snapshot, feed: this.pushFeed(this.snapshot.feed, lines) };
  }

  private pushFeed(feed: FeedEntry[], lines: FeedLine[]): FeedEntry[] {
    if (!lines.length) return feed;
    const at = this.now();
    const next = [...feed];
    for (const line of lines) {
      // A line of the same group, written moments ago and still the latest of its group, takes the new rows.
      const index = line.group ? next.findLastIndex((e) => e.group === line.group) : -1;
      const prior = index >= 0 ? next[index] : undefined;
      if (prior?.format && at - prior.at < MERGE_MS && next.length - index <= 3) {
        const n = (prior.count ?? 0) + (line.count ?? 0);
        next[index] = { ...prior, at, count: n, text: prior.format(n) };
        continue;
      }
      next.push({ ...line, id: ++this.feedId, at });
    }
    return next.slice(-FEED_LIMIT);
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }
}

/** Two boards place every row the same way. */
function sameBoard(a: Board, b: Board): boolean {
  if (a.rows.length !== b.rows.length) return false;
  for (let i = 0; i < a.rows.length; i++) {
    const x = a.rows[i];
    const y = b.rows[i];
    if (x.row !== y.row || x.phase !== y.phase || x.bucket !== y.bucket || x.decision !== y.decision) return false;
  }
  return true;
}
