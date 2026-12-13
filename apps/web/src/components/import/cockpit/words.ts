import type { ImportRowCause, CategorySource } from "@myfinancespace/core/imports";
import type { CategoryGroup, TxnType } from "@myfinancespace/core/types";
import type { AgentActivity, MilestoneCode, PlanField } from "./process";

/** Words for the codes the core and the process store use (Article 6: codes, not copy). Unknown codes get a neutral word. */

export const LANE_NAMES: Record<string, string> = {
  "lane:duplicate": "Duplicates",
  "lane:excluded": "Left out",
  "lane:failed": "Can’t read",
  asked: "Needs your input",
};
export const laneName = (key: string) => LANE_NAMES[key] ?? "Other";

export const LANE_HINTS: Record<string, string> = {
  "lane:duplicate": "Already in your ledger, so left out unless you bring them back",
  "lane:excluded": "Left out by choice",
  "lane:failed": "Rows the layout can’t read",
  asked: "Waiting on your answers",
};

export const CAUSE_SHORT: Record<ImportRowCause, string> = {
  "unsettled-account": "Account?",
  "no-category": "Category?",
  "one-sided-transfer": "Transfer?",
  unreadable: "Can’t read",
  "after-today": "After today",
  "source-skipped": "Source left out",
  "same-account": "Same account",
  "left-out": "Left out",
  duplicate: "Duplicate",
};

export const CAUSE_LONG: Record<ImportRowCause, string> = {
  "unsettled-account": "Which of your accounts this row’s source is hasn’t been settled yet.",
  "no-category": "Nothing files this row in a category yet.",
  "one-sided-transfer": "It’s filed as a transfer, but the account on the other side isn’t known yet.",
  unreadable: "The statement’s layout, as it stands, can’t read this row.",
  "after-today": "It’s dated after today, so it can’t be saved.",
  "source-skipped": "You chose not to import this row’s source.",
  "same-account": "It moves money within the same account.",
  "left-out": "You left it out.",
  duplicate: "It’s already in your ledger.",
};

/** Series colours by category group: the categories are the model’s figures, not the user’s hand (Article 10). */
export const GROUP_COLOR: Record<CategoryGroup, string> = {
  income: "var(--c1)",
  essentials: "var(--c2)",
  lifestyle: "var(--c5)",
  commitments: "var(--c4)",
  transfers: "var(--c3)",
};
export const groupColor = (group: CategoryGroup | undefined) => (group ? (GROUP_COLOR[group] ?? "var(--c-neutral)") : "var(--c-neutral)");

export const GROUP_NAMES: Record<CategoryGroup, string> = {
  income: "Income",
  essentials: "Essentials",
  lifestyle: "Lifestyle",
  commitments: "Commitments",
  transfers: "Transfers",
};

export const SOURCE_WORDS: Record<CategorySource, string> = {
  row: "Your own choice",
  transfer: "A transfer rule the agent set for moves between your accounts",
  tag: "The statement’s own tag, mapped to your category by the agent",
  payee: "A rule for this payee",
  habit: "How you filed this payee before",
  fallback: "The catch-all category: nothing else files this payee",
};

export const TYPE_LABEL: Record<TxnType, string> = {
  income: "Income",
  expense: "Expense",
  transfer: "Transfer between your accounts",
  investment: "Investment",
  emi: "Loan repayment",
  card_payment: "Card bill payment",
  refund: "Refund",
  interest: "Interest",
  dividend: "Dividend",
};

const FIELD_WORDS: Record<PlanField, string> = {
  layout: "statement columns",
  defaultAccount: "the statement’s account",
  accounts: "accounts",
  tags: "tags to categories",
  payees: "payees",
  transfers: "internal transfers",
  fallback: "catch-all categories",
  newCategories: "new categories",
  removeCategories: "categories",
  method: "payment methods",
};

export function activityWords(activity: AgentActivity, model: string): string {
  switch (activity.code) {
    case "starting":
      return `Waiting for ${model}`;
    case "analysing":
      return "Working through the statement";
    case "planning": {
      const fields = [...new Set(activity.fields.map((f) => FIELD_WORDS[f]).filter(Boolean))];
      return fields.length ? `Mapping ${fields.slice(0, 3).join(", ")}${fields.length > 3 ? " and more" : ""}` : "Updating the plan";
    }
    case "delegating":
      return "Handing payees to the Decision Engine";
    case "asking":
      return "Writing questions for you";
    case "account":
      return "Preparing an account for you to add";
    case "reviewing":
      return "Preparing the final review";
    case "writing":
      return "Writing to you";
    case "waiting-user":
      return "Waiting for your input";
    case "review-ready":
      return "Review ready";
    case "stopped":
      return "Stopped";
    default:
      return "Idle";
  }
}

export const MILESTONE_WORDS: Record<MilestoneCode, string> = {
  structure: "Understand the statement",
  accounts: "Identify accounts",
  categories: "Classify transactions",
  input: "Settle exceptions",
  review: "Prepare the review",
};
