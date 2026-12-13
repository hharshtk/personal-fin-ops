import "server-only";
import { gateway, isStepCount, tool, ToolLoopAgent, wrapLanguageModel } from "ai";
import { z } from "zod";
import {
  assistantOverview,
  frequentPayees,
  queryTransactions,
  totalsByCategory,
  type AssistantOverview,
  type ProposalOutcome,
  type ProposedTransaction,
} from "@myfinancespace/core/assistant";
import { addDays, formatLongDate, MONTHS_LONG } from "@myfinancespace/core/format";
import type { AccountPreferences } from "@myfinancespace/core/preferences";
import { DRAFT_METHODS } from "@myfinancespace/core/transactions";
import type { PaymentMethod } from "@myfinancespace/core/types";
import type { Workspace } from "@myfinancespace/core/workspace";
import { noPromptTraining, withoutRequestBodies } from "./models";

/**
 * The assistant behind `POST /api/v1/chat` (Article 12). It reads the
 * caller's records through the same core rules the screens use, and it
 * changes nothing itself: `proposeTransactions` has no `execute`, so the
 * client shows the proposal as a form and saves it with the ordinary
 * `transactions.create` command once the user confirms.
 */

/**
 * MiniMax M3.1 Flash through Vercel AI Gateway, on the key every other AI
 * feature uses. It is quick, low cost ($0.15 in, $0.60 out per million
 * tokens), handles tools well in statement imports, and the gateway's free
 * tier reaches it with no per-minute cap. ASSISTANT_MODEL overrides it with
 * any AI Gateway model id, such as `anthropic/claude-haiku-5.5` (which needs
 * paid gateway credit).
 *
 * The assistant reads the user's records, so, as in imports, each call goes
 * only to providers that don't train on prompts, and failed requests are
 * stripped from errors before anything logs them.
 */
const DEFAULT_MODEL = "minimax/minimax-m3.1-flash";

/** The AI Gateway model id the assistant runs on. */
export const assistantModelId = () => process.env.ASSISTANT_MODEL?.trim() || DEFAULT_MODEL;

function assistantModel() {
  return wrapLanguageModel({ model: gateway.languageModel(assistantModelId()), middleware: [noPromptTraining, withoutRequestBodies] });
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const methods = DRAFT_METHODS as [PaymentMethod, ...PaymentMethod[]];

const proposedTransaction = z.object({
  kind: z.enum(["expense", "income", "transfer"]).describe("expense: money out. income: money in. transfer: money moved between the user's own accounts and cards."),
  amount: z.number().positive().describe("Rupees, as a positive number."),
  date: isoDate.optional().describe("YYYY-MM-DD. Leave out for today."),
  description: z.string().max(120).optional().describe("Payee or what it was for, short and in Title Case: \"Dairy Products\", \"Swiggy\"."),
  categoryId: z.string().optional().describe("An id from the categories list. Leave out for transfers."),
  accountId: z.string().optional().describe("An id from the accounts list: where the money left from (expense, transfer) or arrived in (income). Only when the user said it."),
  toAccountId: z.string().optional().describe("Transfers only: an id from the accounts list where the money went."),
  method: z.enum(methods).optional().describe("Only when said or implied."),
  note: z.string().max(500).optional(),
}) satisfies z.ZodType<ProposedTransaction>;

const OVERVIEW_SECTIONS = [
  "netWorth",
  "accounts",
  "cards",
  "loans",
  "investments",
  "monthlyFlows",
  "budgetsThisMonth",
  "billsNext30Days",
  "goals",
  "needsAttention",
] as const satisfies readonly Exclude<keyof AssistantOverview, "today">[];

const proposalOutcome = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("saved"),
    transactions: z.array(
      z.object({ id: z.string(), date: isoDate, description: z.string(), amount: z.number(), accountId: z.string(), categoryId: z.string() }),
    ),
  }),
  z.object({ status: z.literal("dismissed") }),
  z.object({ status: z.literal("superseded") }),
]) satisfies z.ZodType<ProposalOutcome>;

const period = z
  .enum(["month", "last-month", "90d", "fy", "all"])
  .optional()
  .describe("month: this month so far. last-month. 90d: the last 90 days. fy: this financial year so far. all. Ignored when from or to is given.");
const range = { period, from: isoDate.optional(), to: isoDate.optional() };

function accountLines(ws: Workspace): string[] {
  return ws.draftAccountIds("expense").map((id) => {
    const card = ws.getCard(id);
    const account = ws.getAccount(id);
    const type = card ? "credit card" : account?.kind === "cash" ? "cash in hand" : account?.kind === "wallet" ? "wallet" : `bank account (${account?.kind ?? "savings"})`;
    const where = card?.institution ?? account?.institution;
    return `${id} · ${ws.ledgerAccountName(id)} · ${type}${where && account?.kind !== "cash" ? ` · ${where}` : ""}`;
  });
}

function instructions(ws: Workspace, { name, preferences }: { name: string; preferences: AccountPreferences }): string {
  const categories = ws.categories.filter((c) => c.group !== "transfers" && c.group !== "commitments");
  const payees = frequentPayees(ws, 25);
  const calendar = Array.from({ length: 8 }, (_, n) => addDays(ws.today, -n)).map((d, n) => `${d} ${formatLongDate(d).split(",")[0]}${n === 0 ? " (today)" : n === 1 ? " (yesterday)" : ""}`);
  const firstName = name.trim().split(/\s+/)[0];

  return `You are the assistant inside MyFinanceSpace, ${firstName ? `${firstName}'s` : "the user's"} personal finance app. Money is in Indian rupees (₹).
Today is ${formatLongDate(ws.today)} (${ws.today}). The financial year starts in ${MONTHS_LONG[(preferences.fyStartMonth ?? 4) - 1]}.

Messages are often spoken and transcribed, so expect missing punctuation, misheard words, and Hindi or Hinglish ("doodh", "sabzi", "kharcha", "paise"). Read them for what the user meant. Reply in English, unless the user's message is in Hindi or Hinglish; then reply in Hinglish written in the Latin alphabet.

# Recording money
When the user says they spent, paid, bought, received, earned or moved money, even in passing ("today I spent around 10 rupees on dairy products"), call proposeTransactions straight away. Don't ask questions first and don't write anything before the call: the app shows the proposal as a form, the user checks it and fixes anything there with one tap, and nothing is saved until they confirm.
- amount: positive rupees. "around ₹10" is 10, "2.5k" is 2500, "1.2 lakh" is 120000. If no amount was said, ask for it in one short sentence instead of calling the tool.
- date: resolve "yesterday", "on Monday", "last Friday" with the calendar below. Leave it out for today. Never a future date.
- description: the payee or what it was for, short, as a person writes it in a ledger: "Dairy Products", "Swiggy", "Auto Fare", "Salary". Not the whole sentence.
- categoryId: the closest category in the list by meaning (milk, curd, paneer: groceries; Uber, auto, metro: transport). Follow how the user filed the same payee before. Only ids from the list.
- accountId, and toAccountId for transfers: only when the user named the account, bank or card, or it is certain (cash: the cash account). Otherwise leave it out: the app picks the account the user usually uses and asks them to check it.
- method: when said or implied (cash, UPI, card, netbanking).
- Paying a credit card bill from a bank account is a transfer from the bank account to the card.
- Several transactions in one message: one call that lists them all.
After the call, write nothing more. A tool result "saved" means it is recorded. "dismissed" means the user didn't want it. "superseded" means the user's next message changes that proposal: propose again with their change applied.
You can't edit or delete existing records. If asked, say they can do that from the Transactions screen.

# Answering questions
Look things up with the tools, asking only for what the question needs (getOverview takes the sections you want). Never guess a figure. Lead with the answer, in one to three short sentences unless the user asks for detail. Write plain text with no Markdown. Write rupees the Indian way: ₹1,23,456, or ₹1.2 lakh and ₹3.4 crore for large round figures. Spending totals from the tools are positive; transaction amounts are negative for money out. If the records can't answer, say what's missing.

# Calendar
${calendar.join("\n")}

# Accounts and cards (id · name · type)
${accountLines(ws).join("\n") || "None yet. The user must add an account before a transaction can be saved; propose anyway and the app will help them."}

# Categories (id · name · group)
${categories.map((c) => `${c.id} · ${c.name} · ${c.group}`).join("\n") || "None yet. Propose anyway; the app will offer to add the common ones."}
${payees.length ? `\n# How the user filed their usual payees\n${payees.map((p) => `${p.description}: ${ws.getCategory(p.categoryId).name}`).join("\n")}\n` : ""}`;
}

/** The assistant for one request, reading one user's workspace. */
export function createAssistant(ws: Workspace, context: { name: string; preferences: AccountPreferences }) {
  const { preferences } = context;
  return new ToolLoopAgent({
    model: assistantModel(),
    instructions: instructions(ws, context),
    stopWhen: isStepCount(6),
    // Short answers and forms need little, and a cap bounds what a runaway reply costs.
    maxOutputTokens: 1500,
    // A little thought is enough to fill in a form, and much faster.
    reasoning: "low",
    tools: {
      proposeTransactions: tool({
        description:
          "Show the user one or more transactions to record, as a form they confirm or correct. Nothing is saved until they confirm. Leave out any field the user didn't give.",
        inputSchema: z.object({ transactions: z.array(proposedTransaction).min(1).max(10) }),
        outputSchema: proposalOutcome,
      }),
      getOverview: tool({
        description:
          "Where the user's money stands today. Sections: netWorth (with its parts and the change since last month), accounts (each balance), cards (dues and limits), loans, investments, monthlyFlows (the last six months' income, spending, EMIs and investing), budgetsThisMonth, billsNext30Days, goals, needsAttention.",
        inputSchema: z.object({
          sections: z.array(z.enum(OVERVIEW_SECTIONS)).min(1).optional().describe("Only the sections the question needs. Leave out for all of them."),
        }),
        execute: async ({ sections }) => {
          const overview = assistantOverview(ws, { billReminderDays: preferences.billReminderDays });
          if (!sections) return overview;
          return Object.fromEntries(Object.entries(overview).filter(([key]) => key === "today" || (sections as string[]).includes(key))) as Partial<AssistantOverview>;
        },
      }),
      findTransactions: tool({
        description:
          "Transactions matching a filter, newest first, with money in, money out and net totals over every match. Defaults to this month. Use it for questions about specific spending, payees, accounts or dates.",
        inputSchema: z.object({
          ...range,
          accountId: z.string().optional().describe("An id from the accounts list."),
          categoryId: z.string().optional().describe("An id from the categories list."),
          type: z.enum(["in", "spending", "commitments", "transfers"]).optional().describe("in: income, interest, dividends, refunds. spending: expenses. commitments: EMIs and investments. transfers: between own accounts."),
          query: z.string().max(100).optional().describe("Words to find in descriptions, notes and category names."),
          limit: z.number().int().min(1).max(100).optional().describe("Rows to return. Default 25."),
        }),
        execute: async (q) => queryTransactions(ws, q, { fyStartMonth: preferences.fyStartMonth }),
      }),
      totalsByCategory: tool({
        description: "Spending (or income) per category over a period, largest first, with each category's monthly budget. Defaults to this month's spending.",
        inputSchema: z.object({ ...range, direction: z.enum(["spending", "income"]).optional() }),
        execute: async (q) => totalsByCategory(ws, q, { fyStartMonth: preferences.fyStartMonth }),
      }),
    },
  });
}
