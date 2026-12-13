/**
 * The assistant's contract and the rules behind its tools (CONSTITUTION.md,
 * Articles 2, 3 and 12).
 *
 * `POST /api/v1/chat` (`chat.send`) takes `{ messages }`, the conversation as
 * AI SDK UI messages, and streams the reply in the AI SDK UI message stream
 * format. The assistant reads the caller's records through the tools below
 * and never writes them itself: to add a transaction it calls
 * `proposeTransactions`, a tool the client runs. The client shows each
 * proposal as a form, the user confirms or changes it, and the client saves
 * it with the ordinary `transactions.create` command, which the user can
 * undo. The client reports what happened as the tool's output
 * (`ProposalOutcome`).
 *
 * Everything here is pure, so the web app, the phone apps and the server
 * resolve a proposal and answer a query the same way.
 */
import type { PreciseMoney } from "./api";
import { DRAFT_METHODS, draftKindOf, filterTransactions, periodRange, resolvePeriod, transactionTotals, TYPE_GROUPS } from "./transactions";
import type { TransactionDraft, TransactionKind, TxnFilter } from "./transactions";
import type { CategoryGroup, ISODate, PaymentMethod, Transaction, TxnType } from "./types";
import type { Workspace } from "./workspace";

/** Tool names, which are also the `tool-<name>` part types in the message stream. */
export const ASSISTANT_TOOLS = {
  proposeTransactions: "proposeTransactions",
  getOverview: "getOverview",
  findTransactions: "findTransactions",
  totalsByCategory: "totalsByCategory",
} as const;

/* ───────────── What a reply cost ───────────── */

/**
 * What `chat.send` reports about a reply, as the assistant message's AI SDK
 * metadata: `model` when the reply starts, the rest once it ends. Every field
 * is optional, and a client shows what it gets. The web app shows it in
 * development only.
 */
export interface AssistantReplyMetadata {
  /** The AI Gateway model id that wrote the reply. */
  model?: string;
  /** The host AI Gateway sent the last model call to, such as `togetherai`. */
  provider?: string;
  /** Model calls the reply took: one, plus one after each round of tool calls. */
  steps?: number;
  /** Tokens over every model call in the reply. */
  usage?: AssistantReplyUsage;
  /** What AI Gateway billed for the reply's model calls, when it reports it. Sub-cent, so a display figure, not a ledger amount. */
  cost?: PreciseMoney;
  /** From the reply's start to its end, on the server. */
  durationMs?: number;
}

export interface AssistantReplyUsage {
  inputTokens?: number;
  /** Input tokens the provider read from its prompt cache, which bill for less. */
  cachedInputTokens?: number;
  outputTokens?: number;
  /** Output tokens spent thinking before answering. */
  reasoningTokens?: number;
  totalTokens?: number;
}

/* ───────────── Proposing transactions ───────────── */

/**
 * One transaction as the assistant heard it. Only `kind` and `amount` are
 * required: the assistant leaves out what the user didn't say, and
 * `resolveProposedTransaction` fills it in.
 */
export interface ProposedTransaction {
  kind: TransactionKind;
  /** Rupees, greater than zero. The sign comes from `kind`. */
  amount: number;
  /** Defaults to today. */
  date?: ISODate;
  /** Who was paid or who paid, as the user would write it: "Milk and curd", "Swiggy". */
  description?: string;
  categoryId?: string;
  /** The account or card money left (expense, transfer) or arrived in (income). */
  accountId?: string;
  /** Transfers only: where the money went. */
  toAccountId?: string;
  method?: PaymentMethod;
  note?: string;
}

/** `proposeTransactions` input. Several when the user mentioned several at once. */
export interface TransactionProposal {
  transactions: ProposedTransaction[];
}

/** `proposeTransactions` output, which the client sends back once the user has answered the form. */
export type ProposalOutcome =
  | {
      status: "saved";
      transactions: { id: string; date: ISODate; description: string; amount: number; accountId: string; categoryId: string }[];
    }
  | { status: "dismissed" }
  /** The user spoke or wrote again before answering the form: their next message changes this proposal. */
  | { status: "superseded" };

/** A form field the user may need to check. */
export type ProposalField = "date" | "description" | "category" | "account" | "toAccount";

export interface ResolvedProposal {
  draft: TransactionDraft;
  /**
   * Fields the user didn't mention, or mentioned as something that doesn't
   * exist, which were filled in from their habits instead. The form points
   * them out. A field with only one possible value is never listed.
   */
  guessed: ProposalField[];
}

/** How many recent transactions count as the user's habits. */
const HABIT_WINDOW = 300;
const MAX_DESCRIPTION = 120;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `allowed`, most used in `used` first. Ties keep `allowed`'s order. */
function rankByUse(allowed: readonly string[], used: readonly (string | undefined)[]): string[] {
  const counts = new Map<string, number>();
  for (const value of used) if (value !== undefined) counts.set(value, (counts.get(value) ?? 0) + 1);
  return allowed
    .map((value, index) => ({ value, index, count: counts.get(value) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .map((x) => x.value);
}

/** The most used of `allowed` in `used`, or undefined when none was used. */
function mostUsed(allowed: readonly string[], used: readonly (string | undefined)[]): string | undefined {
  const set = new Set(allowed);
  const relevant = used.filter((v): v is string => v !== undefined && set.has(v));
  return relevant.length ? rankByUse(allowed, relevant)[0] : undefined;
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Transactions newest first. Sorted here, because stored and demonstration records arrive in different orders. */
function newestFirst(txns: readonly Transaction[]): Transaction[] {
  return [...txns].sort((a, b) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1));
}

/** The user's recent transactions of one kind, newest first. */
function habits(ws: Workspace, kind: TransactionKind): Transaction[] {
  return newestFirst(ws.transactions)
    .slice(0, HABIT_WINDOW)
    .filter((t) => draftKindOf(t) === kind);
}

/**
 * The ways to fill each choice in a draft of this kind, most likely first:
 * the accounts and categories the user picks most often for it.
 */
export function draftChoices(ws: Workspace, draft: Pick<TransactionDraft, "kind" | "accountId" | "categoryId" | "description">) {
  const past = habits(ws, draft.kind);
  const accounts = ws.draftAccountIds(draft.kind);
  const categories = ws.draftCategories(draft.kind).map((c) => c.id);
  const samePayee = draft.description.trim() ? past.filter((t) => sameText(t.description, draft.description)).map((t) => t.categoryId) : [];
  // What the user did for this same category counts three times over their habits in general.
  const sameCategory = past.filter((t) => t.categoryId === draft.categoryId).map((t) => t.accountId);
  return {
    accountIds: rankByUse(accounts, [...sameCategory, ...sameCategory, ...sameCategory, ...past.map((t) => t.accountId)]),
    toAccountIds: rankByUse(
      accounts.filter((id) => id !== draft.accountId),
      past.filter((t) => t.accountId === draft.accountId).map((t) => t.counterpartyId),
    ),
    // The same payee's categories count twice: they say more than the user's habits in general.
    categoryIds: rankByUse(categories, [...samePayee, ...samePayee, ...past.map((t) => t.categoryId)]),
  };
}

/**
 * A form-ready draft from what the assistant heard. Anything missing or
 * unknown is filled from the user's habits: the account they use most for
 * that category, the category they gave the same payee before, the method
 * their account implies. The form flags those fields (`guessed`) so one
 * look, and at most one tap, fixes a wrong guess.
 */
export function resolveProposedTransaction(ws: Workspace, proposed: ProposedTransaction): ResolvedProposal {
  const guessed = new Set<ProposalField>();
  const kind: TransactionKind = proposed.kind === "income" || proposed.kind === "transfer" ? proposed.kind : "expense";
  const past = habits(ws, kind);
  const accounts = ws.draftAccountIds(kind);
  const categories = ws.draftCategories(kind).map((c) => c.id);
  const cashIds = new Set(ws.cashAccounts.filter((a) => a.kind === "cash").map((a) => a.id));
  const cardIds = new Set(ws.cards.map((c) => c.id));

  const amount = Number.isFinite(proposed.amount) && proposed.amount > 0 ? String(Math.round(proposed.amount * 100) / 100) : "";

  let date = ws.today;
  if (proposed.date && ISO_DATE.test(proposed.date)) {
    if (proposed.date > ws.today) guessed.add("date");
    else date = proposed.date;
  } else if (proposed.date) guessed.add("date");

  let description = (proposed.description ?? "").trim().slice(0, MAX_DESCRIPTION);

  let categoryId = proposed.categoryId && categories.includes(proposed.categoryId) ? proposed.categoryId : "";
  if (!categoryId && kind !== "transfer") {
    const samePayee = description ? past.filter((t) => sameText(t.description, description)).map((t) => t.categoryId) : [];
    categoryId = mostUsed(categories, samePayee) ?? mostUsed(categories, past.map((t) => t.categoryId)) ?? categories[0] ?? "";
    if (categories.length > 1) guessed.add("category");
  }
  if (!description && kind !== "transfer" && categoryId) {
    description = ws.getCategory(categoryId).name;
    guessed.add("description");
  }

  let accountId = proposed.accountId && accounts.includes(proposed.accountId) ? proposed.accountId : "";
  if (!accountId) {
    // The method narrows the guess: cash comes from a cash account, "card" most likely from a credit card.
    const byMethod =
      proposed.method === "Cash" ? accounts.filter((id) => cashIds.has(id)) : proposed.method === "Card" ? accounts.filter((id) => cardIds.has(id)) : [];
    const pool = byMethod.length ? byMethod : accounts;
    accountId =
      mostUsed(pool, past.filter((t) => t.categoryId === categoryId).map((t) => t.accountId)) ??
      mostUsed(pool, past.map((t) => t.accountId)) ??
      pool[0] ??
      "";
    if (accounts.length > 1 && !(byMethod.length === 1 && proposed.method === "Cash")) guessed.add("account");
  }

  let toAccountId = "";
  if (kind === "transfer") {
    const others = accounts.filter((id) => id !== accountId);
    toAccountId = proposed.toAccountId && others.includes(proposed.toAccountId) ? proposed.toAccountId : "";
    if (!toAccountId) {
      toAccountId = mostUsed(others, past.filter((t) => t.accountId === accountId).map((t) => t.counterpartyId)) ?? others[0] ?? "";
      if (others.length > 1) guessed.add("toAccount");
    }
  }

  let method: PaymentMethod;
  if (cashIds.has(accountId)) method = "Cash";
  else if (proposed.method && DRAFT_METHODS.includes(proposed.method) && proposed.method !== "Cash") method = proposed.method;
  else if (cardIds.has(accountId)) method = "Card";
  else {
    const used = past.filter((t) => t.accountId === accountId).map((t) => t.method);
    method = (mostUsed(DRAFT_METHODS.filter((m) => m !== "Cash"), used) as PaymentMethod | undefined) ?? (kind === "transfer" ? "IMPS" : "UPI");
  }

  const draft: TransactionDraft = {
    kind,
    amount,
    date,
    description,
    // A transfer's category is chosen when it is planned (`planTransaction`), as in the full form.
    categoryId: kind === "transfer" ? (categories[0] ?? "") : categoryId,
    accountId,
    toAccountId,
    method,
    note: (proposed.note ?? "").trim(),
  };
  return { draft, guessed: [...guessed] };
}

/* ───────────── Reading the records ───────────── */

/** A transaction as the assistant reads it: names instead of ids where a person would use one. */
export interface AssistantTransaction {
  id: string;
  date: ISODate;
  description: string;
  /** Signed rupees from the account's side: negative is money out. */
  amount: number;
  type: TxnType;
  category: string;
  account: string;
  toAccount?: string;
  method: PaymentMethod;
  note?: string;
}

function readable(ws: Workspace, t: Transaction): AssistantTransaction {
  return {
    id: t.id,
    date: t.date,
    description: t.description,
    amount: t.amount,
    type: t.type,
    category: ws.getCategory(t.categoryId).name,
    account: ws.ledgerAccountName(t.accountId, { withMask: false }),
    ...(t.counterpartyId && { toAccount: ws.ledgerAccountName(t.counterpartyId, { withMask: false }) }),
    method: t.method,
    ...(t.note && { note: t.note }),
  };
}

/** A span of days: a named period ("month", "last-month", "90d", "fy", "all"), or `from` and `to`. */
export interface PeriodQuery {
  period?: string;
  from?: ISODate;
  to?: ISODate;
}

/** `findTransactions` input. */
export interface TransactionQuery extends PeriodQuery {
  accountId?: string;
  categoryId?: string;
  /** "in", "spending", "commitments" or "transfers". */
  type?: string;
  /** Matched against descriptions, notes and category names. */
  query?: string;
  /** How many rows to return, newest first. Totals always cover every match. */
  limit?: number;
}

export interface TransactionQueryResult {
  from: ISODate;
  to: ISODate;
  count: number;
  moneyIn: number;
  /** Zero or negative. */
  moneyOut: number;
  net: number;
  /** Transfers between the user's own accounts match but aren't counted as money in or out. */
  leavesOutInternal: boolean;
  transactions: AssistantTransaction[];
  /** More matched than `transactions` lists. */
  truncated: boolean;
}

interface QueryContext {
  fyStartMonth?: number;
}

function rangeOf(ws: Workspace, q: PeriodQuery, defaultPeriod: string, { fyStartMonth }: QueryContext): [ISODate, ISODate] {
  const valid = (d?: string) => (d && ISO_DATE.test(d) ? d : undefined);
  const from = valid(q.from);
  const to = valid(q.to);
  const period = from || to ? "custom" : (q.period ?? defaultPeriod);
  return periodRange(period, { asOf: ws.today, ledgerStart: ws.ledgerStart, fyStartMonth }, { from, to });
}

const DEFAULT_ROWS = 25;
const MAX_ROWS = 100;

/** `findTransactions`: the matching transactions, newest first, and their totals. Uses the same filter as the Transactions screen. */
export function queryTransactions(ws: Workspace, q: TransactionQuery, ctx: QueryContext = {}): TransactionQueryResult {
  const filter: TxnFilter = { accountId: q.accountId, categoryId: q.categoryId, type: q.type, query: q.query };
  const [from, to] = rangeOf(ws, q, resolvePeriod({ ...filter, period: q.period }, "month"), ctx);
  const rows = newestFirst(filterTransactions(ws.transactions, filter, [from, to], (id) => ws.getCategory(id).name));
  const totals = transactionTotals(rows, q.accountId);
  const limit = Math.max(1, Math.min(MAX_ROWS, Math.floor(q.limit ?? DEFAULT_ROWS)));
  return {
    from,
    to,
    count: rows.length,
    moneyIn: totals.moneyIn,
    moneyOut: totals.moneyOut,
    net: totals.net,
    leavesOutInternal: totals.leavesOutInternal,
    transactions: rows.slice(0, limit).map((t) => readable(ws, t)),
    truncated: rows.length > limit,
  };
}

/** `totalsByCategory` input. */
export interface CategoryTotalsQuery extends PeriodQuery {
  /** Spending (expenses less refunds), or income. Defaults to spending. */
  direction?: "spending" | "income";
}

export interface CategoryTotal {
  categoryId: string;
  name: string;
  group: CategoryGroup;
  /** Positive: what was spent, or what came in. */
  amount: number;
  count: number;
  /** The monthly budget, for spending categories that have one. */
  monthlyBudget?: number;
}

export interface CategoryTotalsResult {
  from: ISODate;
  to: ISODate;
  direction: "spending" | "income";
  total: number;
  categories: CategoryTotal[];
}

/** `totalsByCategory`: spending or income per category over a period, largest first. */
export function totalsByCategory(ws: Workspace, q: CategoryTotalsQuery, ctx: QueryContext = {}): CategoryTotalsResult {
  const direction = q.direction === "income" ? "income" : "spending";
  const [from, to] = rangeOf(ws, q, "month", ctx);
  const types: readonly TxnType[] = direction === "income" ? TYPE_GROUPS.in : ["expense", "refund"];
  const byCategory = new Map<string, { amount: number; count: number }>();
  for (const t of ws.transactions) {
    if (t.date < from || t.date > to || !types.includes(t.type)) continue;
    const line = byCategory.get(t.categoryId) ?? { amount: 0, count: 0 };
    line.amount += direction === "income" ? t.amount : -t.amount;
    line.count += 1;
    byCategory.set(t.categoryId, line);
  }
  const categories = [...byCategory.entries()]
    .map(([categoryId, line]) => {
      const category = ws.getCategory(categoryId);
      return {
        categoryId,
        name: category.name,
        group: category.group,
        amount: Math.round(line.amount * 100) / 100,
        count: line.count,
        ...(category.budget && { monthlyBudget: category.budget }),
      };
    })
    .sort((a, b) => b.amount - a.amount);
  return { from, to, direction, total: Math.round(categories.reduce((s, c) => s + c.amount, 0) * 100) / 100, categories };
}

/** `getOverview`: where the user's money stands today. */
export function assistantOverview(ws: Workspace, { billReminderDays = 7, months = 6 }: { billReminderDays?: number; months?: number } = {}) {
  const txns = ws.transactions;
  const paid = ws.paidOccurrenceIds(txns);
  const worth = ws.netWorthNow(txns);
  const portfolio = ws.portfolioSummary();
  return {
    today: ws.today,
    netWorth: {
      total: worth.netWorth,
      assets: worth.assets,
      liabilities: worth.liabilities,
      bankAndCash: worth.liquid,
      deposits: worth.deposits,
      investments: worth.investments,
      retirement: worth.retirement,
      property: worth.realEstate,
      vehicles: worth.vehicles,
      gold: worth.gold,
      loans: worth.loans,
      cardDues: worth.cards,
      changeSinceLastMonth: ws.netWorthChange(txns),
    },
    accounts: ws.cashAccounts.map((a) => ({ id: a.id, name: ws.ledgerAccountName(a.id, { withMask: false }), kind: a.kind, balance: ws.accountBalance(a.id, txns) })),
    cards: ws.cards.map((c) => {
      const s = ws.cardStatus(c.id, txns);
      return { id: c.id, name: c.name, outstanding: s.outstanding, limit: c.limit, available: s.available, statementDue: s.statementDue, nextStatementOn: s.nextStatement };
    }),
    loans: ws.loans.map((l) => {
      const s = ws.loanStatus(l.id);
      return { id: l.id, name: l.name, lender: l.lender, outstanding: s.outstanding, emi: l.emi, nextEmiOn: s.next?.date, emisLeft: s.remainingCount };
    }),
    investments: { invested: portfolio.invested, current: portfolio.current, gain: portfolio.gain },
    /** Month by month, oldest first, ending with this month so far. */
    monthlyFlows: ws.monthFlows(txns).slice(-months),
    budgetsThisMonth: ws.budgetFor(ws.month, txns).map((b) => ({ category: b.category.name, budget: b.budget, spent: b.actual, remaining: b.remaining })),
    billsNext30Days: ws.upcomingBills(txns, paid, { days: 30, limit: 20 }).map((b) => ({
      name: ws.getCommitment(b.o.commitmentId)?.name ?? "Bill",
      dueOn: b.o.date,
      amount: b.amount,
      status: b.status,
    })),
    goals: ws.goals.map((g) => {
      const p = ws.goalProgress(g.id);
      return { name: g.name, target: g.target, saved: p.saved, targetDate: g.targetDate };
    }),
    needsAttention: ws.attentionItems(txns, paid, billReminderDays).map((i) => ({ severity: i.severity, title: i.title, detail: i.detail })),
  };
}

export type AssistantOverview = ReturnType<typeof assistantOverview>;

/**
 * Payees the user records most, with the category they usually get, so the
 * assistant files a new one the way the user filed the last.
 */
export function frequentPayees(ws: Workspace, limit = 30): { description: string; categoryId: string; count: number }[] {
  const byPayee = new Map<string, { description: string; categories: string[] }>();
  for (const t of newestFirst(ws.transactions).slice(0, HABIT_WINDOW)) {
    if (draftKindOf(t) === "transfer") continue;
    const key = t.description.trim().toLowerCase();
    if (!key) continue;
    const entry = byPayee.get(key) ?? { description: t.description.trim(), categories: [] };
    entry.categories.push(t.categoryId);
    byPayee.set(key, entry);
  }
  return [...byPayee.values()]
    .map((p) => ({ description: p.description, categoryId: rankByUse([...new Set(p.categories)], p.categories)[0], count: p.categories.length }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}
