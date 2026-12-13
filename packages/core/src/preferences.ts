/**
 * Preferences that belong to the account and sync across devices
 * (CONSTITUTION.md, Article 11). Device preferences (theme, density, rail state)
 * stay on each device and are not here.
 */
import type { NumberSystem } from "./format";
import { IMPORT_DECISION_MODELS, IMPORT_DEFAULT_DECISION_MODEL, IMPORT_DEFAULT_MODEL, IMPORT_MODELS } from "./import-models";
import { TRANSCRIPTION_DEFAULT_MODEL, transcriptionModel } from "./transcription";

export interface AccountPreferences {
  numberSystem: NumberSystem;
  compactFigures: boolean;
  fyStartMonth: 1 | 4;
  weekStart: 0 | 1;
  billReminderDays: number;
  budgetAlertAt: number;
  defaultTxnPeriod: "month" | "90d" | "fy" | "all";
  showPaise: boolean;
  /** An AI Gateway model id from TRANSCRIPTION_MODELS, or an older id from REPLACED_TRANSCRIPTION_MODELS, which stands for its replacement. */
  transcriptionModel: string;
  /** The model that runs statement imports, an AI Gateway id from IMPORT_MODELS. */
  importModel: string;
  /** The model that files an import's payees one at a time, an AI Gateway id from IMPORT_DECISION_MODELS. */
  importDecisionModel: string;
}

export const DEFAULT_ACCOUNT_PREFERENCES: AccountPreferences = {
  numberSystem: "indian",
  compactFigures: true,
  fyStartMonth: 4,
  weekStart: 1,
  billReminderDays: 7,
  budgetAlertAt: 90,
  defaultTxnPeriod: "month",
  showPaise: false,
  // The cheapest model, so a reset never costs more.
  transcriptionModel: TRANSCRIPTION_DEFAULT_MODEL,
  importModel: IMPORT_DEFAULT_MODEL,
  importDecisionModel: IMPORT_DEFAULT_DECISION_MODEL,
};

const PREFERENCE_CHOICES: { [K in keyof AccountPreferences]: (v: unknown) => boolean } = {
  numberSystem: (v) => v === "indian" || v === "international",
  compactFigures: (v) => typeof v === "boolean",
  fyStartMonth: (v) => v === 1 || v === 4,
  weekStart: (v) => v === 0 || v === 1,
  billReminderDays: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 60,
  budgetAlertAt: (v) => Number.isInteger(v) && (v as number) > 0 && (v as number) <= 200,
  defaultTxnPeriod: (v) => v === "month" || v === "90d" || v === "fy" || v === "all",
  showPaise: (v) => typeof v === "boolean",
  // Replaced ids stay valid, so an older app that sends one is not refused (Article 5).
  transcriptionModel: (v) => typeof v === "string" && transcriptionModel(v) !== undefined,
  importModel: (v) => typeof v === "string" && IMPORT_MODELS.some((m) => m.id === v),
  importDecisionModel: (v) => typeof v === "string" && IMPORT_DECISION_MODELS.some((m) => m.id === v),
};

/**
 * The preferences a `preferences.update` command changes, checked one by one.
 * Unknown keys are refused, so a typo never silently does nothing.
 */
export function validatePreferences(patch: unknown): { ok: true; value: Partial<AccountPreferences> } | { ok: false; errors: Record<string, string> } {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) return { ok: false, errors: { preferences: "Send the preferences as a JSON object." } };
  const errors: Record<string, string> = {};
  const value: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(patch)) {
    const check = PREFERENCE_CHOICES[key as keyof AccountPreferences];
    if (!check) errors[key] = `${key} isn’t a preference.`;
    else if (!check(v)) errors[key] = `That isn’t a valid value for ${key}.`;
    else value[key] = v;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: value as Partial<AccountPreferences> };
}
