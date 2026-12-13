/**
 * The models a statement import runs on, all called through the Vercel AI
 * Gateway with the server's AI_GATEWAY_API_KEY, so one key reaches every
 * provider. The user picks two, each an account preference (Article 11):
 *
 * - the agent model (`importModel`, IMPORT_MODELS) reads a PDF or a photo,
 *   works out the statement's layout, asks the user what it can't tell, and
 *   files payees itself when the decision model can't;
 * - the decision model (`importDecisionModel`, IMPORT_DECISION_MODELS) files
 *   the statement's payees one at a time, answering which category each
 *   belongs in, with odds.
 *
 * What the importer sends goes through Vercel to the model's `provider`.
 * Removing an id is a breaking change (Article 5): a model its provider
 * retires stays listed until clients have moved off it, and the server falls
 * back to the default for an id it doesn't know.
 */
export interface ImportModel {
  /** Stable id clients store and send: the model's AI Gateway id. */
  id: string;
  /** The model's id on the AI Gateway. */
  serviceModel: string;
  name: string;
  /**
   * Who makes the model. What the importer sends goes to them or, for an
   * open-weights model, to a host the gateway picks.
   */
  provider: string;
  /** What it's suited to, in a few words. */
  note: string;
  /** List prices in USD per million tokens, on 13 Dec 2026. */
  usdPerMillionInput: string;
  usdPerMillionOutput: string;
  /** Reads PDFs and photos of statements. Without it, the model imports spreadsheets and CSVs only. */
  readsDocuments: boolean;
  /** The model's weights are published, so anyone can run it. */
  openWeights?: boolean;
}

/**
 * Agent models: each calls tools and returns structured output, and every
 * provider or host the gateway routes it to has agreed not to train on
 * prompts. The server holds the gateway to that on every call. Most also read
 * PDFs and pictures (`readsDocuments`) and show their reasoning. Each was
 * tried on a whole import before it was listed. Cheapest first.
 */
export const IMPORT_MODELS: readonly ImportModel[] = [
  {
    id: "openai/gpt-5-nano",
    serviceModel: "openai/gpt-5-nano",
    name: "GPT-5 nano",
    provider: "OpenAI",
    note: "Lowest cost. Often asks what it could work out, or stops early.",
    usdPerMillionInput: "0.05",
    usdPerMillionOutput: "0.40",
    readsDocuments: true,
  },
  {
    id: "openai/gpt-oss-120b",
    serviceModel: "openai/gpt-oss-120b",
    name: "gpt-oss-120b",
    provider: "OpenAI",
    note: "OpenAI’s open model. Very low cost, but uneven: it sometimes skips sorting payees.",
    usdPerMillionInput: "0.10",
    usdPerMillionOutput: "0.50",
    readsDocuments: false,
    openWeights: true,
  },
  {
    id: "anthropic/claude-haiku-5.5",
    serviceModel: "anthropic/claude-haiku-5.5",
    name: "Claude Haiku 5.5",
    provider: "Anthropic",
    note: "Low cost, and careful with the import’s steps.",
    usdPerMillionInput: "0.10",
    usdPerMillionOutput: "0.50",
    readsDocuments: true,
  },
  {
    id: "minimax/minimax-m3.1-flash",
    serviceModel: "minimax/minimax-m3.1-flash",
    name: "MiniMax M3.1 Flash",
    provider: "MiniMax",
    note: "Fast, and follows the import’s steps well.",
    usdPerMillionInput: "0.15",
    usdPerMillionOutput: "0.60",
    readsDocuments: false,
    openWeights: true,
  },
  {
    id: "google/gemini-3.1-flash-lite",
    serviceModel: "google/gemini-3.1-flash-lite",
    name: "Gemini 3.1 Flash-Lite",
    provider: "Google",
    note: "Fine for tidy statements with tags, like Paytm’s.",
    usdPerMillionInput: "0.25",
    usdPerMillionOutput: "1.50",
    readsDocuments: true,
  },
  {
    id: "mistral/mistral-large-3",
    serviceModel: "mistral/mistral-large-3",
    name: "Mistral Large 3",
    provider: "Mistral",
    note: "Careful, but slow: a minute or two for a statement.",
    usdPerMillionInput: "0.50",
    usdPerMillionOutput: "1.50",
    readsDocuments: false,
    openWeights: true,
  },
  {
    id: "google/gemini-3.5-flash-lite",
    serviceModel: "google/gemini-3.5-flash-lite",
    name: "Gemini 3.5 Flash-Lite",
    provider: "Google",
    note: "Better at following the import step by step.",
    usdPerMillionInput: "0.30",
    usdPerMillionOutput: "2.50",
    readsDocuments: true,
  },
  {
    id: "zai/glm-4.7",
    serviceModel: "zai/glm-4.7",
    name: "GLM 4.7",
    provider: "Z.ai",
    note: "Sometimes leaves payees to the catch-all category.",
    usdPerMillionInput: "0.60",
    usdPerMillionOutput: "2.20",
    readsDocuments: false,
    openWeights: true,
  },
  {
    id: "google/gemini-3.8-flash",
    serviceModel: "google/gemini-3.8-flash",
    name: "Gemini 3.8 Flash",
    provider: "Google",
    note: "Recommended: careful with layouts and accounts.",
    usdPerMillionInput: "0.75",
    usdPerMillionOutput: "3.75",
    readsDocuments: true,
  },
  {
    id: "google/gemini-4-hydrogen",
    serviceModel: "google/gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen",
    provider: "Google",
    note: "Gemini 4’s fast model.",
    usdPerMillionInput: "1.50",
    usdPerMillionOutput: "7.50",
    readsDocuments: true,
  },
  {
    id: "google/gemini-4-neon",
    serviceModel: "google/gemini-4-neon",
    name: "Gemini 4 Neon",
    provider: "Google",
    note: "Stronger reasoning, for messy statements and scans.",
    usdPerMillionInput: "3.00",
    usdPerMillionOutput: "15.00",
    readsDocuments: true,
  },
  {
    id: "google/gemini-4-argon",
    serviceModel: "google/gemini-4-argon",
    name: "Gemini 4 Argon",
    provider: "Google",
    note: "Gemini 4’s most thorough reasoning. Costs the most.",
    usdPerMillionInput: "4.00",
    usdPerMillionOutput: "20.00",
    readsDocuments: true,
  },
];

export const IMPORT_DEFAULT_MODEL = "google/gemini-3.8-flash";

/** The model with `id`, or the default for an id no longer offered. */
export const importModelOf = (id: string | undefined): ImportModel =>
  IMPORT_MODELS.find((m) => m.id === id) ?? IMPORT_MODELS.find((m) => m.id === IMPORT_DEFAULT_MODEL)!;

/**
 * Tokens a typical statement import uses, for the cost shown beside each
 * model. On 13 Dec 2026 a 41-row statement in Paytm's layout, with one round
 * of questions and a proposal, took about 17,000 in and 3,400 out on Gemini
 * 3.8 Flash; this allows for a longer statement with more tags and a second
 * round of questions. A PDF or photo read by the model, or a statement whose
 * payees the agent model files itself, uses more.
 */
export const TYPICAL_IMPORT_TOKENS = { input: 40_000, output: 8_000 } as const;

/** What a typical import costs with `model` at list price: USD, as a decimal string. */
export function typicalImportCost(model: ImportModel): string {
  const usd = (TYPICAL_IMPORT_TOKENS.input * Number(model.usdPerMillionInput) + TYPICAL_IMPORT_TOKENS.output * Number(model.usdPerMillionOutput)) / 1_000_000;
  return usd.toFixed(4);
}

/* ───────────── Decision models ───────────── */

/**
 * A model that answers a closed question (which of these categories?) with
 * odds for each option instead of writing text, so it bills input tokens
 * only. The import asks one per payee (`./import-decisions`).
 */
export interface ImportDecisionModel {
  /** Stable id clients store and send: the model's AI Gateway id. */
  id: string;
  name: string;
  /** Who runs the model, and so receives each payee's name and example rows. */
  provider: string;
  /** What it's suited to, in a few words. */
  note: string;
  /** List price in USD per million input tokens, on 13 Dec 2026. Decision models write no output tokens. */
  usdPerMillionInput: string;
  /**
   * Every provider the gateway routes the model to has agreed not to train on
   * prompts, and the server holds the gateway to that. False when the gateway
   * records no such agreement: the payees could be used for training.
   */
  noTraining: boolean;
}

/** Cheapest first. */
export const IMPORT_DECISION_MODELS: readonly ImportDecisionModel[] = [
  {
    id: "liquid/d1.2",
    name: "Liquid d1.2",
    provider: "Liquid AI",
    note: "Lowest cost. Less sure of itself than Ultra, so it leaves more payees for you.",
    usdPerMillionInput: "0.02",
    noTraining: false,
  },
  {
    id: "liquid/d1.2-ultra",
    name: "Liquid d1.2 Ultra",
    provider: "Liquid AI",
    note: "Liquid’s most accurate decision model.",
    usdPerMillionInput: "0.042",
    noTraining: false,
  },
  {
    id: "liquid/d1.3-ultra",
    name: "Liquid d1.3 Ultra",
    provider: "Liquid AI",
    note: "Liquid’s newest, at Ultra’s price.",
    usdPerMillionInput: "0.042",
    noTraining: false,
  },
  {
    id: "microsoft/decision-1.1",
    name: "Microsoft Decision 1.1",
    provider: "Microsoft",
    note: "Ultra’s price, kept out of training, and decisive.",
    usdPerMillionInput: "0.042",
    noTraining: true,
  },
  {
    id: "google/gemini-decision-1",
    name: "Gemini Decision 1",
    provider: "Google",
    note: "Google’s decision model.",
    usdPerMillionInput: "0.10",
    noTraining: true,
  },
  {
    id: "openai/gpt-6-luna-decisions",
    name: "GPT-6 Luna Decisions",
    provider: "OpenAI",
    note: "OpenAI’s decision model.",
    usdPerMillionInput: "0.10",
    noTraining: true,
  },
];

export const IMPORT_DEFAULT_DECISION_MODEL = "liquid/d1.2-ultra";

/** The decision model with `id`, or the default for an id no longer offered. */
export const importDecisionModelOf = (id: string | undefined): ImportDecisionModel =>
  IMPORT_DECISION_MODELS.find((m) => m.id === id) ?? IMPORT_DECISION_MODELS.find((m) => m.id === IMPORT_DEFAULT_DECISION_MODEL)!;

/**
 * Payees a typical statement sends to the decision model, and the input
 * tokens each takes, for the cost shown beside each model. On 13 Dec 2026 a
 * payee with seven categories took about 200 tokens; a workspace's own
 * categories and a few example rows make it about twice that.
 */
export const TYPICAL_DECISION_PAYEES = 300;
const TOKENS_PER_DECISION = 400;

/** What deciding a typical statement's payees costs with `model` at list price: USD, as a decimal string. */
export function typicalDecisionCost(model: ImportDecisionModel): string {
  return ((TYPICAL_DECISION_PAYEES * TOKENS_PER_DECISION * Number(model.usdPerMillionInput)) / 1_000_000).toFixed(4);
}
