/**
 * Preferences that belong to the account and sync across devices
 * (CONSTITUTION.md, Article 11). Device preferences (theme, density, rail state)
 * stay on each device and are not here.
 */
import type { NumberSystem } from "./format";
import { TRANSCRIPTION_DEFAULT_MODEL } from "./transcription";

export interface AccountPreferences {
  numberSystem: NumberSystem;
  compactFigures: boolean;
  fyStartMonth: 1 | 4;
  weekStart: 0 | 1;
  billReminderDays: number;
  budgetAlertAt: number;
  defaultTxnPeriod: "month" | "90d" | "fy" | "all";
  showPaise: boolean;
  /** An AI Gateway model id from TRANSCRIPTION_MODELS. */
  transcriptionModel: string;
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
};
