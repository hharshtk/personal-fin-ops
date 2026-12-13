import "server-only";
import { generateText, isStepCount, Output, pruneMessages, tool, ToolLoopAgent, type JSONValue, type LanguageModel, type ModelMessage } from "ai";
import { z } from "zod";
import {
  accountCandidates,
  describeImportFile,
  filingTallies,
  mergeImportPlan,
  newAccountPatch,
  patchFromUpdate,
  payeesToFile,
  planImport,
  readImportPlan,
  summarizeImport,
  type CategorisePayeesResult,
  type ImportAnswers,
  type ImportFile,
  type ImportNewAccount,
  type ImportNewAccountOutcome,
  type ImportPlan,
  type ImportPlanUpdate,
  type ImportProposal,
  type ImportProposalOutcome,
  type ImportQuestions,
  type PayeeDecision,
  type PayeeToFile,
  type UpdatePlanResult,
} from "@myfinancespace/core/imports";
import { CATEGORY_QUESTION, FILING_HINTS, filingOptions, payeeDecisionRequest, readPayeeDecision, type FilingOption } from "@myfinancespace/core/import-decisions";
import { formatLongDate } from "@myfinancespace/core/format";
import { firstError } from "@myfinancespace/core/records";
import type { ISODate, PaymentMethod } from "@myfinancespace/core/types";
import type { WorkspaceData } from "@myfinancespace/core/workspace";
import { DecisionError, inParallel, type DecisionService } from "./decisions";

/**
 * The import agent behind `POST /api/v1/imports/<id>/chat` (Article 12).
 *
 * It works out how to turn one uploaded statement into the user's records,
 * and it never writes a record itself:
 * - `updatePlan` changes the import's plan and answers with how the plan now
 *   reads the whole file (`summarizeImport`), so the agent checks each change
 *   against every row without reading them.
 * - `categorisePayees` files the payees nothing else files: with the user's
 *   decision model, one request per payee, and with a categoriser sub-agent
 *   that reads the rest in batches if the decision model gives out. It streams its
 *   progress as preliminary outputs, so the client shows each payee as it is
 *   filed.
 * - `askUser`, `createAccount` and `proposeImport` have no `execute`: the
 *   client shows the questions as a form, an account the user doesn't have as
 *   its own form for adding one, and the plan as a review, and sends the
 *   user's answer back as the tool's output. The import is only saved when the user
 *   confirms the review, with the ordinary `imports.commit` command.
 */

/**
 * The model is the agent model the user chose for imports (Settings, or the
 * import page), through the AI Gateway: the chat route builds it with
 * `importModel` and hands it in. The categoriser runs on the same model with
 * less thinking.
 */
/**
 * Answer room for one agent step: a tool call (a plan can run to many rules)
 * and its thinking. Thinking counts against it, and small reasoning models can
 * think for 8,000 tokens before one tool call; a step cut short ends the turn.
 */
const STEP_OUTPUT_TOKENS = 16_000;
/** Rate limits and overloads are waited out, not failed. */
const RETRIES = 3;
/** Thinking: enough for the agent to follow the workflow and settle what it can, little for filing payees. */
const AGENT_REASONING = "medium";
const CATEGORISER_REASONING = "low";
/**
 * The providers that summarise their thinking only when asked. The agent's
 * summaries stream to the client as reasoning parts, so the user sees what it
 * is working out; the gateway passes each provider its own options.
 */
const THOUGHT_SUMMARIES = { google: { thinkingConfig: { includeThoughts: true } }, openai: { reasoningSummary: "auto" } };

const METHODS = ["UPI", "Card", "NEFT", "IMPS", "NACH", "Auto-debit", "Cash", "Netbanking", "ATM"] as const satisfies readonly PaymentMethod[];
const GROUPS = ["income", "essentials", "lifestyle", "commitments", "transfers"] as const;
/*
 * The tool contracts are lean on purpose: every field costs tokens on every
 * step. Bounds on columns and lengths are left to `readImportPlan`, which
 * checks the merged plan before it is kept, and `updatePlan` answers with its
 * error.
 */
const column = z.number().int();
const nullableColumn = column.nullable().optional();

/* ───────────── Tool contracts ───────────── */

const transferRule = z.object({
  tag: z.string().nullish().describe("Rows with exactly this tag."),
  contains: z.string().nullish().describe("Rows whose description contains this."),
  counterpart: z.string().describe("The other account: a source label, or one of the user's accounts by name."),
  direction: z.enum(["out", "in"]).nullish().describe("Only for unsigned rows: out = money left the row's account."),
});

const planUpdate = z
  .object({
    layout: z
      .object({
        table: column.optional(),
        headerRow: column.optional(),
        date: column.optional(),
        dateOrder: z.enum(["DMY", "MDY", "YMD"]).optional(),
        description: z.array(column).max(5).optional(),
        amount: nullableColumn.describe("A signed amount column."),
        debit: nullableColumn,
        credit: nullableColumn,
        drCr: nullableColumn.describe("Says Dr or Cr beside an unsigned amount."),
        invertSign: z.boolean().nullable().optional().describe("true when money out shows as positive."),
        account: nullableColumn.describe("Names the user's account on each row."),
        category: nullableColumn,
        reference: nullableColumn,
        balance: nullableColumn,
        note: z.array(column).max(5).nullable().optional(),
      })
      .nullish()
      .describe("null removes a column."),
    defaultAccount: z.string().nullable().optional().describe("Single-account statements: the label every row gets."),
    accounts: z
      .array(
        z.object({
          label: z.string().describe("A source label, exactly."),
          action: z.enum(["existing", "create", "skip", "unset"]),
          id: z.string().nullish().describe("existing: the account's or card's name, as listed."),
          type: z.enum(["savings", "current", "cash", "wallet", "card"]).nullish(),
          name: z.string().nullish(),
          institution: z.string().nullish().describe("The bank, app or issuer."),
          mask: z.string().nullish().describe("Last 4 digits."),
          openingBalance: z.number().nullish().describe("Rupees before the first row, only if the user said."),
          network: z.enum(["Visa", "Mastercard", "RuPay", "Amex"]).nullish(),
          limit: z.number().nullish(),
          statementDay: z.number().int().nullish(),
          dueDay: z.number().int().nullish(),
        }),
      )
      .max(20)
      .nullish(),
    newCategories: z
      .array(z.object({ key: z.string().describe("Short, lower case; refer to it as new:<key>."), name: z.string(), group: z.enum(GROUPS) }))
      .max(30)
      .nullish(),
    removeCategories: z.array(z.string()).max(30).nullish().describe("Keys of new categories to drop."),
    tags: z.array(z.object({ tag: z.string(), category: z.string().nullable() })).max(80).nullish(),
    payees: z.array(z.object({ key: z.string(), category: z.string().nullable() })).max(200).nullish(),
    transfers: z.array(transferRule).max(10).nullish().describe("Replaces every transfer rule."),
    fallback: z.object({ expense: z.string().nullable().optional(), income: z.string().nullable().optional() }).nullish(),
    method: z.enum(METHODS).nullable().optional().describe("How rows were paid when they don't say."),
  })
  .describe("Categories are names from the list, or new:<key>; null removes an entry.");

/** Drops the nulls a model sends for "not given", where null doesn't mean "remove". */
const given = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== "")) as { [K in keyof T]?: Exclude<T[K], null> };

function toPlanUpdate(input: z.infer<typeof planUpdate>): ImportPlanUpdate {
  const { layout, accounts, newCategories, removeCategories, tags, payees, transfers, fallback, ...rest } = input;
  return {
    ...rest,
    ...(layout && { layout }),
    ...(accounts && { accounts: accounts.map((a) => ({ ...given(a), label: a.label, action: a.action })) }),
    ...(newCategories && { newCategories }),
    ...(removeCategories && { removeCategories }),
    ...(tags && { tags }),
    ...(payees && { payees }),
    ...(transfers && { transfers: transfers.map((t) => ({ ...given(t), counterpart: t.counterpart })) }),
    ...(fallback && { fallback }),
  };
}

const questions = z.object({
  questions: z
    .array(
      z.object({
        id: z.string(),
        question: z.string(),
        detail: z.string().nullish().describe("What raised it: counts, totals, dates, an example."),
        options: z
          .array(z.object({ id: z.string(), label: z.string(), detail: z.string().nullish() }))
          .max(8)
          .nullish()
          .describe("Leave out for a question answered in words."),
        multiple: z.boolean().nullish(),
        allowText: z.boolean().nullish().describe("Let the user answer in their own words too."),
      }),
    )
    .min(1)
    .max(6),
}) satisfies z.ZodType<ImportQuestions>;

const answers = z.discriminatedUnion("status", [
  z.object({ status: z.literal("answered"), answers: z.array(z.object({ id: z.string(), choices: z.array(z.string()), text: z.string().optional() })) }),
  z.object({ status: z.literal("superseded") }),
]) satisfies z.ZodType<ImportAnswers>;

const newAccount = z.object({
  label: z.string().describe("The source whose rows go to it, exactly as the plan labels it."),
  type: z.enum(["savings", "current", "wallet", "card"]),
  name: z.string().describe("A short name, such as “Kotak Savings” or “Paytm Wallet”."),
  institution: z.string().nullish().describe("The bank, app or issuer."),
  mask: z.string().nullish().describe("Last 4 digits, if the statement shows them."),
  network: z.enum(["Visa", "Mastercard", "RuPay", "Amex"]).nullish().describe("Cards only."),
  detail: z.string().nullish().describe("What you saw: rows, totals, dates."),
}) satisfies z.ZodType<ImportNewAccount>;

const newAccountOutcome = z.discriminatedUnion("status", [
  z.object({ status: z.literal("created"), id: z.string(), name: z.string() }),
  z.object({ status: z.literal("skipped") }),
  z.object({ status: z.literal("superseded") }),
]) satisfies z.ZodType<ImportNewAccountOutcome>;

const proposal = z.object({
  summary: z.string().describe("Two or three sentences: what will be added, where, and what you assumed."),
}) satisfies z.ZodType<ImportProposal>;

const outcome = z.discriminatedUnion("status", [
  z.object({ status: z.literal("imported"), transactions: z.number(), duplicatesSkipped: z.number(), accountsCreated: z.number(), categoriesCreated: z.number() }),
  z.object({ status: z.literal("changes-requested"), request: z.string() }),
  z.object({ status: z.literal("dismissed") }),
  z.object({ status: z.literal("superseded") }),
]) satisfies z.ZodType<ImportProposalOutcome>;

/* ───────────── The categorisers ───────────── */

const CATEGORISER = `You file payees from an Indian bank, card or wallet statement into the user's own categories.
For each payee choose the one category whose meaning fits best, using the payee's name and the example rows.
${FILING_HINTS}
Payees that are only a person's name, or that you can't place, get "unsure". Use only the refs listed. Money coming in only goes to an income category.`;

const filing = z.object({ payees: z.array(z.object({ key: z.string(), category: z.string().describe("A ref from the list, or unsure.") })) });

/** Payees per categoriser call: about 4,000 tokens in and 2,500 out. */
const BATCH = 100;
/** The most payees one categorisePayees call files, busiest first; the agent can call it again for the rest. */
const PAYEES_PER_CALL = 300;
/**
 * Decisions each preliminary output carries at least: enough that none is
 * missed between two renders. An output also carries every decision since the
 * one before, so a batch the import model files at once reaches the client
 * whole, and the client can move each of its payees' rows as it lands.
 */
const RECENT = 8;

type Filed = { decision: PayeeDecision; ref?: string };
const decisionBase = (p: PayeeToFile) => ({ key: p.key, payee: p.payee, rows: p.rows, moneyIn: p.moneyIn });

/**
 * The decision model, one request per payee, a few at a time. Yields each
 * payee as its answer lands, with the payees still on their way. Stops at the
 * first refusal that every payee would get (no credit, the service down) and
 * yields the payees it didn't decide.
 */
async function* fileWithDecision(
  service: DecisionService,
  payees: PayeeToFile[],
  options: FilingOption[],
  note: string | undefined,
  signal: AbortSignal | undefined,
): AsyncGenerator<(Filed & { deciding: string[] }) | { stopped: unknown; rest: PayeeToFile[] }> {
  const stop = new AbortController();
  const both = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const decided = new Set<string>();
  try {
    const steps = inParallel(payees, service.concurrency, async (payee): Promise<Filed> => {
      const built = payeeDecisionRequest(payee, options, note);
      // No category fits the money's direction (money in, and no income categories): nothing to ask.
      if (!built) return { decision: { ...decisionBase(payee), outcome: "left" } };
      const answers = await service.decide(built.request, both);
      return readPayeeDecision(payee, answers[CATEGORY_QUESTION], built.refs);
    });
    for await (const step of steps) {
      const deciding = step.running.map((p) => p.payee);
      if (step.error === undefined) {
        decided.add(step.item.key);
        yield { ...step.result!, deciding };
        continue;
      }
      if (signal?.aborted) throw step.error;
      if (step.error instanceof DecisionError && !step.error.fatal) {
        decided.add(step.item.key);
        yield { decision: { ...decisionBase(step.item), outcome: "failed" }, deciding };
        continue;
      }
      yield { stopped: step.error, rest: payees.filter((p) => !decided.has(p.key)) };
      return;
    }
  } finally {
    // Requests still on their way once this stops aren't needed.
    stop.abort();
  }
}

/** The import model, a batch of payees per call. Yields each batch's payees, and the next batch's. */
async function* fileWithModel(
  model: LanguageModel,
  payees: PayeeToFile[],
  options: FilingOption[],
  note: string | undefined,
  signal: AbortSignal | undefined,
): AsyncGenerator<{ filed: Filed[]; deciding: string[] }> {
  // Short refs for the categoriser (1, 2, 3…), each standing for a category id or new:<key>.
  const refs = new Map(options.map((o, i) => [String(i + 1), o]));
  // Some models answer with the category's name instead of its ref: a name only one category has is read as that category.
  const named = new Map<string, FilingOption | undefined>();
  for (const o of options) {
    const name = o.name.trim().toLowerCase();
    named.set(name, named.has(name) ? undefined : o);
  }
  const optionOf = (answer: string | undefined) => (answer === undefined ? undefined : (refs.get(answer.trim()) ?? named.get(answer.trim().toLowerCase())));
  for (let i = 0; i < payees.length; i += BATCH) {
    const batch = payees.slice(i, i + BATCH);
    const { output } = await generateText({
      model,
      instructions: CATEGORISER,
      // Lines, not JSON: a third of the tokens.
      prompt: [
        "Categories (ref · name · group):",
        ...[...refs].map(([ref, o]) => `${ref} · ${o.name} · ${o.group}`),
        ...(note ? ["", `The user said: ${note}`] : []),
        "",
        "Payees (key · payee · rows · money in or out · an example row):",
        ...batch.map((p) => `${p.key} · ${p.payee} · ${p.rows} · ${p.moneyIn ? "in" : "out"} · ${p.examples[0]?.slice(0, 100) ?? ""}`),
      ].join("\n"),
      output: Output.object({ schema: filing }),
      // About 25 tokens a payee, and a little thought.
      maxOutputTokens: 6000,
      maxRetries: RETRIES,
      reasoning: CATEGORISER_REASONING,
      abortSignal: signal,
    });
    const chosen = new Map(output.payees.map((p) => [p.key, p.category]));
    yield {
      filed: batch.map((payee): Filed => {
        const option = optionOf(chosen.get(payee.key));
        return option && (option.group === "income") === payee.moneyIn
          ? { decision: { ...decisionBase(payee), outcome: "filed", category: option.name }, ref: option.ref }
          : { decision: { ...decisionBase(payee), outcome: "left" } };
      }),
      deciding: payees.slice(i + BATCH, i + 2 * BATCH).map((p) => p.payee),
    };
  }
}

/** What the agent reads of a categorisePayees output: the counts and examples, not every decision. */
function categorisedForAgent({ filed, unsure, examples, message, summary }: CategorisePayeesResult): JSONValue {
  return { filed, unsure, examples, ...(message && { message }), ...(summary && { summary }) } as unknown as JSONValue;
}

/* ───────────── The agent ───────────── */

/** The agent's fixed instructions: first, so a provider's prompt cache can keep them. */
const RULES = `You import a bank, credit card or wallet statement the user uploaded into MyFinanceSpace, their personal finance app. Money is in Indian rupees (₹).

You never save anything yourself. You build the import's plan with updatePlan; proposeImport then shows the user every row as it will be saved, and nothing is saved until they confirm there.

# How to work
1. Check the layout against the file description: the date, description and amount columns, the date order, and the sign. "How the plan reads the file" below shows how the current plan reads every row, and is brought up to date after each updatePlan: fix the layout until no rows fail, dates look right, and money out (spending) is negative. Statements often show money out as positive, especially card statements: check each source's moneyIn and moneyOut (the file's amounts as read, before transfer rules) make sense.
2. Settle which of the user's accounts each source is. Sources are the values of the file's account column (Paytm, PhonePe and Google Pay statements name the bank account or UPI Lite on each row), or, for a single-account statement, one label you set as defaultAccount from the statement details, such as "HDFC Bank ••1234".
   - Map a source without asking only when exactly one of the user's accounts has the same bank and the same last digits. When some of their accounts could be it, ask with askUser: offer those accounts first, then "Add a new account", then "Leave these rows out". Don't guess.
   - When none of the user's accounts could be it, or the user chose to add one, call createAccount for that source with what the statement says (type, name, bank, last digits). The user adds the account with the app's own form, which asks for everything else, and the source then goes to it. One call per source; call it for several sources at once if needed. Never ask for an account's details with askUser, and don't use the "create" action in updatePlan.
   - Wallets such as UPI Lite, Paytm Wallet or Amazon Pay are accounts of their own (type wallet): unless the user already has that wallet, call createAccount for it. Cash in hand is not a wallet. Topping one up from a bank ("Add Money", "Automatic Add Money", a Self-Transfer tag) moves money between the user's own accounts: add a transfer rule from those rows to the wallet, with direction "out" when the file leaves those amounts unsigned.
   - Paying a credit card bill from a bank account is a transfer to the card. A card the user doesn't have goes through createAccount too (type card): its form asks for the limit and the statement and due days.
3. File every row in a category. Map each tag in the file's category column to one of the user's categories yourself (tags); when none fits, add a category (newCategories) and refer to it as new:<key>. Ask only about a tag whose meaning isn't clear. Once the accounts are settled, set fallback.expense, and fallback.income if money comes in, to the closest catch-all categories for whatever is left. Then, when the file has no tags or many rows are left to the fallback, call categorisePayees: it files those payees one by one, so don't ask the user how to file ordinary payees.
   - If the user has no categories, propose a short list based on the file and confirm it with askUser.
   - Money sent to people by name is spending (or a loan, or a gift), not a transfer between the user's own accounts, unless the user says it is their own account. If there is a lot of it, ask how to file it.
4. Ask everything you need at once: up to 6 questions in one askUser call, only about what you can't settle from the file and the lists below. Keep each question short and plain, give what you saw in detail (row counts, totals, dates, an example), and give an id to every option. Use the answers; never ask the same thing twice.
5. Make as few calls as you can: put everything you already know into one updatePlan, and you may call updatePlan and askUser together.
6. End every turn by calling askUser, createAccount or proposeImport, never by writing the plan or a question out as text. When the plan has no problems left, call proposeImport with a two- or three-sentence summary of what will be added and what you assumed. When problems are left that the file and the user's answers don't settle, ask about them with askUser. "changes-requested" means the user wants something changed: make the change with updatePlan and propose again.

# Rules
- Row and column numbers count from 0, as in the file description.
- Refer to the user's accounts, cards and categories by their exact names from the lists below, and to a category you add as new:<key>.
- Never make up amounts, dates, accounts or last digits. If the file doesn't say, ask.
- Write short plain text, no Markdown. Don't repeat askUser's questions in your text.
- An askUser or proposeImport output of "superseded" means the user wrote a message instead of using the form: read their message as the answer.`;

/*
 * The agent sees the user's accounts and categories by name, never by id: a
 * UUID costs some 20 tokens, and a model copies a name more reliably.
 * `patchFromUpdate` turns names back into ids, and names are unique (an
 * account's with its last digits).
 */
const accountName = (a: { name: string; mask?: string }) => (a.mask ? `${a.name} ••${a.mask}` : a.name);

function accountLines(data: WorkspaceData): string[] {
  return [
    ...data.cashAccounts
      // Deposits never take statement rows.
      .filter((a) => a.kind !== "fd" && a.kind !== "rd")
      .map((a) => [accountName(a), a.kind, a.institution, `opening balance on ${data.openingBalances[a.id]?.on ?? "?"}`].join(" · ")),
    ...data.cards.map((c) => [accountName(c), "credit card", c.institution].join(" · ")),
  ];
}

function categoryLines(data: WorkspaceData): string[] {
  const groups = new Map<string, string[]>();
  for (const c of data.categories) groups.set(c.group, [...(groups.get(c.group) ?? []), c.name]);
  return [...groups].map(([group, names]) => `${group}: ${names.join(", ")}`);
}

/** The plan as the agent reads it: names for ids, and the payee and row choices counted, as the summary already shows their effect. */
function planForAgent(plan: ImportPlan, data: WorkspaceData) {
  const names = new Map<string, string>([
    ...data.categories.map((c): [string, string] => [c.id, c.name]),
    ...data.cashAccounts.map((a): [string, string] => [a.id, accountName(a)]),
    ...data.cards.map((c): [string, string] => [c.id, accountName(c)]),
  ]);
  const name = (id: string | undefined) => (id === undefined ? undefined : (names.get(id) ?? id));
  const { payees, rows, accounts, tags, transfers, fallback, ...rest } = plan;
  return {
    ...rest,
    accounts: Object.fromEntries(Object.entries(accounts).map(([label, t]) => [label, t.action === "existing" ? { action: "existing", account: name(t.id) } : t])),
    ...(tags && { tags: Object.fromEntries(Object.entries(tags).map(([tag, ref]) => [tag, name(ref)])) }),
    ...(transfers && { transfers: transfers.map((t) => ({ ...t, counterpart: name(t.counterpart) })) }),
    ...(fallback && { fallback: { expense: name(fallback.expense), income: name(fallback.income) } }),
    ...(payees && { payees: `${Object.keys(payees).length} payees filed` }),
    ...(rows && { rows: `${Object.keys(rows).length} rows changed in the review` }),
  };
}

/**
 * The agent's system message for one step: the fixed rules, then the user's
 * accounts and categories, the file, and the plan as it stands with how it
 * reads the file. Rebuilt before every step, so the agent always reads the
 * current plan, and the conversation needn't carry each summary.
 */
export function importAgentSystem(ctx: Pick<ImportAgentContext, "records" | "file" | "today" | "importId" | "userName">, plan: ImportPlan): string {
  const { records: data, file, today } = ctx;
  const preview = planImport(data, file, plan, { today, importId: ctx.importId });
  const summary = summarizeImport(data, file, plan, preview);
  const candidates = summary.sources.map((s) => {
    const found = accountCandidates(data, s.label);
    const named = (id: string, fallback: string) => {
      const a = data.cashAccounts.find((x) => x.id === id) ?? data.cards.find((x) => x.id === id);
      return a ? accountName(a) : fallback;
    };
    return `“${s.label}”: ${found.length ? found.map((c) => `${named(c.id, c.name)} (${c.why.join(", ") || "same type"})`).join("; ") : "no likely match among the user's accounts"}`;
  });
  const firstName = ctx.userName.trim().split(/\s+/)[0];

  return `${RULES}

# Today
${formatLongDate(today)} (${today}). The user is ${firstName || "not named"}.

# The user's accounts and cards (name ••last digits · type · bank · opening balance date)
${accountLines(data).join("\n") || "None yet. Every source will be a new account: ask what each one is."}

# The user's categories, by group
${categoryLines(data).join("\n") || "None yet."}

# The file
${JSON.stringify(describeImportFile(file, plan.layout))}

# Likely matches for each source
${candidates.join("\n") || "No sources yet: fix the layout first."}

# The plan so far
${JSON.stringify(planForAgent(plan, data))}

# How the plan reads the file
${JSON.stringify(summary)}`;
}

/** What a tool output already shown in the system message shrinks to in the conversation. */
const UP_TO_DATE = "Done. “How the plan reads the file” in the system message is up to date.";

/**
 * The conversation as the model reads it on each step: updatePlan and
 * categorisePayees outputs lose the summary the system message now carries,
 * and earlier steps' reasoning goes. The user's answers and the proposals
 * stay whole.
 */
function compact(messages: ModelMessage[]): ModelMessage[] {
  return pruneMessages({ messages, reasoning: "before-last-message", emptyMessages: "remove" }).map((m) => {
    if (m.role !== "tool") return m;
    return {
      ...m,
      content: m.content.map((part) => {
        if (part.type !== "tool-result" || part.output.type !== "json") return part;
        const value = part.output.value as Record<string, unknown> | null;
        if (!value || typeof value !== "object" || !("summary" in value)) return part;
        const rest = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "summary"));
        return { ...part, output: { type: "json" as const, value: { ...rest, note: UP_TO_DATE } as JSONValue } };
      }),
    };
  });
}

export interface ImportAgentContext {
  records: WorkspaceData;
  today: ISODate;
  file: ImportFile;
  importId: string;
  plan: ImportPlan;
  userName: string;
  /** The agent model the user chose for imports. */
  model: LanguageModel;
  /** The decision model the user chose, which files payees one at a time. */
  decisions?: DecisionService;
  /** Stores the plan with the import, so the client's review and the next request read it. */
  savePlan: (plan: ImportPlan) => Promise<void>;
}

/** The import agent for one request, on one import. */
export function createImportAgent(ctx: ImportAgentContext) {
  let plan = ctx.plan;
  const preview = () => planImport(ctx.records, ctx.file, plan, { today: ctx.today, importId: ctx.importId });
  const summary = () => summarizeImport(ctx.records, ctx.file, plan, preview());

  /**
   * Points each source the user has just answered a createAccount form for at
   * the account they added (or leaves its rows out), so the plan doesn't wait
   * on the model to do it. Only the answers this request brings: the tool
   * results after the agent's last turn. Whether anything changed.
   */
  async function settleNewAccounts(messages: ModelMessage[]): Promise<boolean> {
    const lastTurn = messages.findLastIndex((m) => m.role !== "tool");
    const inputs = new Map<string, unknown>();
    for (const m of messages) {
      if (m.role !== "assistant" || typeof m.content === "string") continue;
      for (const part of m.content) if (part.type === "tool-call" && part.toolName === "createAccount") inputs.set(part.toolCallId, part.input);
    }
    let next = plan;
    for (const m of messages.slice(lastTurn + 1)) {
      if (m.role !== "tool") continue;
      for (const part of m.content) {
        if (part.type !== "tool-result" || part.toolName !== "createAccount" || part.output.type !== "json") continue;
        const account = newAccount.safeParse(inputs.get(part.toolCallId));
        const outcome = newAccountOutcome.safeParse(part.output.value);
        if (!account.success || !outcome.success) continue;
        const patch = newAccountPatch(account.data, outcome.data, ctx.records);
        if (patch) next = mergeImportPlan(next, patch);
      }
    }
    if (next === plan || !readImportPlan(next).ok) return false;
    plan = next;
    await ctx.savePlan(plan);
    return true;
  }

  const first = importAgentSystem(ctx, plan);
  return new ToolLoopAgent({
    model: ctx.model,
    instructions: first,
    // Each step reads the plan as it stands now, and the history without the summaries it replaces.
    prepareStep: async ({ stepNumber, messages }) => {
      const settled = stepNumber === 0 && (await settleNewAccounts(messages));
      return {
        ...((stepNumber > 0 || settled) && { instructions: importAgentSystem(ctx, plan) }),
        messages: compact(messages),
      };
    },
    stopWhen: isStepCount(10),
    maxOutputTokens: STEP_OUTPUT_TOKENS,
    maxRetries: RETRIES,
    reasoning: AGENT_REASONING,
    providerOptions: THOUGHT_SUMMARIES,
    tools: {
      updatePlan: tool({
        description:
          "Change the import's plan: the layout, which account each source is, categories for tags and payees, transfer rules, fallback categories. Send only what changes. Answers with how the changed plan reads the whole file: rows read, failures, each source's totals, categories, problems left.",
        inputSchema: planUpdate,
        execute: async (update): Promise<UpdatePlanResult> => {
          const next = mergeImportPlan(plan, patchFromUpdate(toPlanUpdate(update), ctx.records, plan));
          const checked = readImportPlan(next);
          if (!checked.ok) return { ok: false, error: firstError(checked.errors), fields: checked.errors };
          plan = next;
          await ctx.savePlan(plan);
          return { ok: true, summary: summary() };
        },
      }),
      categorisePayees: tool({
        description: `File the payees that only the fallback category catches, busiest first, up to ${PAYEES_PER_CALL} a call, with a categoriser that reads every one of them. Use it when the file has no tags, or many rows are left to the fallback. It files into the user's categories and the plan's new ones: add any that are missing first.`,
        inputSchema: z.object({ note: z.string().nullish().describe("Anything the user said about how they file things.") }),
        // Each yield reaches the client as it happens; the last is the output.
        execute: async function* ({ note }, { abortSignal }): AsyncGenerator<CategorisePayeesResult> {
          const all = payeesToFile(preview(), 2000);
          const payees = all.slice(0, PAYEES_PER_CALL);
          if (!payees.length) {
            const message = plan.fallback?.expense
              ? "No payees are left to the fallback category."
              : "It files the payees left to the fallback category, and none is set: set fallback.expense (and fallback.income) with updatePlan, then call categorisePayees again.";
            yield { filed: 0, unsure: 0, examples: [], message };
            return;
          }
          const options = filingOptions(ctx.records.categories, plan.newCategories ?? []);
          if (!options.length) {
            yield { filed: 0, unsure: payees.length, examples: [], message: "There are no categories to file into. Add some with updatePlan first." };
            return;
          }

          const engine = ctx.decisions ? "decision" : "model";
          const decider = ctx.decisions?.model.name;
          const decisions: PayeeDecision[] = [];
          const filed: Record<string, string> = {};
          const land = ({ decision, ref }: Filed) => {
            decisions.push(decision);
            if (ref) filed[decision.key] = ref;
          };
          const counts = () => ({ filed: Object.keys(filed).length, unsure: decisions.length - Object.keys(filed).length });
          let streamed = 0;
          const progress = (deciding: string[]): CategorisePayeesResult => {
            const since = Math.max(0, Math.min(streamed, decisions.length - RECENT));
            streamed = decisions.length;
            return {
              ...counts(),
              examples: [],
              engine,
              ...(decider && { decider }),
              progress: { total: payees.length, done: decisions.length, deciding: deciding.slice(0, 6) },
              decisions: decisions.slice(since),
              tallies: filingTallies(decisions),
            };
          };
          const keep = async () => {
            plan = mergeImportPlan(plan, { payees: filed });
            await ctx.savePlan(plan);
          };

          const notes: string[] = [];
          try {
            let rest = payees;
            if (ctx.decisions) {
              yield progress(payees.slice(0, ctx.decisions.concurrency).map((p) => p.payee));
              rest = [];
              for await (const step of fileWithDecision(ctx.decisions, payees, options, note ?? undefined, abortSignal)) {
                if ("stopped" in step) {
                  // The status and code only: see DecisionError.
                  console.error(`imports.categorise: ${ctx.decisions.model.id} stopped:`, step.stopped instanceof Error ? `${step.stopped.name}: ${step.stopped.message}` : step.stopped);
                  const limited = step.stopped instanceof DecisionError && step.stopped.status === 429;
                  notes.push(`${ctx.decisions.model.name} ${limited ? "reached its limit of requests a minute" : "stopped"} after ${decisions.length} payees, so the import model filed the other ${step.rest.length}.`);
                  rest = step.rest;
                  break;
                }
                land(step);
                yield progress(step.deciding);
              }
            }
            if (rest.length) {
              yield progress(rest.slice(0, BATCH).map((p) => p.payee));
              for await (const step of fileWithModel(ctx.model, rest, options, note ?? undefined, abortSignal)) {
                step.filed.forEach(land);
                yield progress(step.deciding);
              }
            }
          } catch (error) {
            // A minute of filing isn't thrown away when the model fails or the user leaves: the next turn reads what was filed.
            if (Object.keys(filed).length) await keep().catch(() => undefined);
            throw error;
          }

          await keep();
          const left = all.length - payees.length;
          if (left > 0) notes.push(`${left} less frequent payees weren't sent: call categorisePayees again to file them, or leave them to the fallback.`);
          const busiest = [...decisions].sort((a, b) => b.rows - a.rows);
          yield {
            ...counts(),
            examples: busiest.filter((d) => d.outcome === "filed").slice(0, 10).map((d) => ({ payee: d.payee, category: d.category! })),
            ...(notes.length && { message: notes.join(" ") }),
            summary: summary(),
            engine,
            ...(decider && { decider }),
            decisions: busiest,
            tallies: filingTallies(decisions),
          };
        },
        toModelOutput: ({ output }) => ({ type: "json", value: categorisedForAgent(output) }),
      }),
      askUser: tool({
        description:
          "Ask the user what you can't tell from the file: which account a source is, what a wallet or card is, how to file a tag or kind of payment. They answer in a form; up to 6 questions at once.",
        inputSchema: questions,
        outputSchema: answers,
      }),
      createAccount: tool({
        description:
          "Offer the user the app's form for adding an account or card a source is, filled in with what the statement says, when none of theirs is it. They add it there (or leave the source's rows out), and the source then goes to it: the plan in the system message shows it settled.",
        inputSchema: newAccount,
        outputSchema: newAccountOutcome,
      }),
      proposeImport: tool({
        description: "Show the user every row as the plan will save it, for them to check and confirm. Only when the plan has no problems left. Nothing is saved until they confirm.",
        inputSchema: proposal,
        outputSchema: outcome,
      }),
    },
  });
}

export type ImportAgent = ReturnType<typeof createImportAgent>;
