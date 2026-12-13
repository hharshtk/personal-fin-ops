import { categoryRef, type NewImportCategory, type PayeeDecision, type PayeeToFile } from "./imports";
import type { Category, CategoryGroup } from "./types";

/**
 * Filing a statement's payees with a decision model: one that answers a closed
 * question with odds for each option instead of writing text (the user's
 * `importDecisionModel`, from IMPORT_DECISION_MODELS).
 *
 * Each payee is its own request: the payee and its example rows are the input,
 * and one `choice` question offers the user's categories that fit the
 * direction of the money, plus "none of these". The answer is a probability
 * for every option, so a payee is filed only when the top category is likely
 * enough (`DECISION_MIN_CONFIDENCE`); the rest stay with the fallback category
 * for the agent or the user to settle.
 *
 * These are the rules; the server sends the requests (`apps/web/src/server/decisions.ts`).
 */

/** The least confidence at which a decision files a payee: more likely right than not. */
export const DECISION_MIN_CONFIDENCE = 0.5;

/** The option for "none of these". Category names that clash with it get their group added. */
export const UNSURE_OPTION = "None of these";

/** What the categorisers know about Indian payees, for either engine. */
export const FILING_HINTS =
  "Restaurants, cafés, canteens, sweet shops and food delivery (Swiggy, Zomato) are eating out or food; supermarkets, kirana and general stores, dairy, vegetables and quick commerce (Blinkit, Zepto, Instamart, BigBasket) are groceries; pharmacies, hospitals, clinics and labs are health; fuel stations and gas agencies are fuel or transport; Uber, Ola, Rapido, metro, parking and tolls are transport; electricity, water, gas, broadband, mobile and DTH are utilities or bills; Netflix, YouTube, Spotify, Apple and Google services are subscriptions or entertainment; Amazon, Flipkart, Myntra and shops are shopping; Urban Company, salons and laundry are services.";

/** A category a payee can be filed in: the user's (`ref` is its id) or one the plan adds (`new:<key>`). */
export interface FilingOption {
  ref: string;
  name: string;
  group: CategoryGroup;
}

/** The categories payees can be filed in. Transfers are rules, not payees, so they aren't offered. */
export function filingOptions(categories: readonly Category[], planned: readonly NewImportCategory[] = []): FilingOption[] {
  return [
    ...categories.filter((c) => c.group !== "transfers").map((c) => ({ ref: c.id, name: c.name, group: c.group })),
    ...planned.filter((c) => c.group !== "transfers").map((c) => ({ ref: categoryRef(c.key), name: c.name, group: c.group })),
  ];
}

const GROUP_MEANING: Record<Exclude<CategoryGroup, "transfers">, string> = {
  income: "Income: money coming in",
  essentials: "Essentials: spending on needs",
  lifestyle: "Lifestyle: spending on wants",
  commitments: "Commitments: EMIs, SIPs, premiums, rent and other fixed payments",
};

/** One payee's call to a decision model: the shared state the model reads, and the questions about it. */
export interface DecisionRequest {
  state: string;
  questions: Record<string, { type: "choice"; instructions: string; criteria: Record<string, string> }>;
}

/** The question's key in the request and the answer. The model never sees it. */
export const CATEGORY_QUESTION = "category";

/** One payee's request, and the category ref each option key stands for. Undefined when no category fits the money's direction: the payee is left. */
export function payeeDecisionRequest(payee: PayeeToFile, options: readonly FilingOption[], note?: string): { request: DecisionRequest; refs: Map<string, string> } | undefined {
  // Money in only goes to income, money out never does.
  const fits = options.filter((o) => (o.group === "income") === payee.moneyIn);
  if (!fits.length) return undefined;

  // Option keys are what the model reads as the choice: the category's own name, unique and short (Google's API takes 128 characters).
  const refs = new Map<string, string>();
  const criteria: [string, string][] = [[UNSURE_OPTION, "Only a person's name, or a payee none of the other options fits."]];
  const taken = new Set([UNSURE_OPTION.toLowerCase()]);
  for (const o of fits) {
    let key = o.name.trim().slice(0, 100) || o.ref.slice(0, 100);
    if (taken.has(key.toLowerCase())) key = `${key} (${o.group})`;
    if (taken.has(key.toLowerCase())) key = `${key} ${refs.size + 1}`;
    taken.add(key.toLowerCase());
    refs.set(key, o.ref);
    // Each option's criterion names its category: options that only share their group's meaning read as one, and the odds spread across them.
    const meaning = GROUP_MEANING[o.group as Exclude<CategoryGroup, "transfers">];
    criteria.push([key, `The payee belongs in the user's “${o.name.trim().slice(0, 100)}” category${meaning ? ` (${meaning})` : ""}.`]);
  }

  const instructions = [
    `Which of the user's ${payee.moneyIn ? "income" : "spending"} categories should this payee from their Indian bank, card or wallet statement be filed in?`,
    FILING_HINTS,
    `Choose "${UNSURE_OPTION}" for a payee that is only a person's name, or that you can't place.`,
    ...(note?.trim() ? [`The user said how they file things: ${note.trim().slice(0, 500)}`] : []),
  ].join("\n");

  const state = [
    `Payee: ${payee.payee}`,
    `${payee.moneyIn ? "Money in" : "Money out"}, ${payee.rows} row${payee.rows === 1 ? "" : "s"} in this statement`,
    ...(payee.examples.length ? ["Example rows:", ...payee.examples] : []),
  ].join("\n");

  // fromEntries keeps every name as the object's own key, "__proto__" included.
  return { request: { state, questions: { [CATEGORY_QUESTION]: { type: "choice", instructions, criteria: Object.fromEntries(criteria) } } }, refs };
}

/**
 * A `choice` answer as a decision model returns it. `confidence` is how sure it
 * is of `choice`: the choice's probability, or the provider's own measure when
 * it gives no odds. Read defensively: anything missing leaves the payee.
 */
export interface ChoiceAnswer {
  type?: string;
  choice?: string;
  probabilities?: Record<string, number>;
  confidence?: number;
}

const round = (p: number) => Math.round(p * 1000) / 1000;

/** How a payee's answer files it: the decision to show, and the category ref when it is filed. */
export function readPayeeDecision(payee: PayeeToFile, answer: ChoiceAnswer | undefined, refs: ReadonlyMap<string, string>): { decision: PayeeDecision; ref?: string } {
  const base = { key: payee.key, payee: payee.payee, rows: payee.rows, moneyIn: payee.moneyIn };
  if (!answer || typeof answer.choice !== "string") return { decision: { ...base, outcome: "failed" } };

  const probabilities = Object.entries(answer.probabilities ?? {}).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]));
  const confidence = typeof answer.confidence === "number" && Number.isFinite(answer.confidence) ? answer.confidence : (probabilities.find(([key]) => key === answer.choice)?.[1] ?? 0);
  if (!probabilities.some(([key]) => key === answer.choice)) probabilities.push([answer.choice, confidence]);
  const top = probabilities
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([key, p]) => ({ name: key, p: round(p), ...(key === UNSURE_OPTION && { unsure: true as const }) }));

  const ref = refs.get(answer.choice);
  const decision: PayeeDecision = { ...base, outcome: "left", confidence: round(confidence), top };
  if (!ref || confidence < DECISION_MIN_CONFIDENCE) return { decision };
  return { decision: { ...decision, outcome: "filed", category: answer.choice }, ref };
}
