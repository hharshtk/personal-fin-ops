import type { AccountPreferences } from "./preferences";
import type { ISODate } from "./types";
import type { WorkspaceData } from "./workspace";

/**
 * The error body every /api/v1 endpoint returns (CONSTITUTION.md, Article 4).
 * Clients branch on `code`, never on `message`, and treat a code they don't
 * recognise as a generic failure (Article 5).
 */
export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

/**
 * `GET /api/v1/workspace`: the signed-in user's records, the shape
 * `createWorkspace` takes, plus who they are and their "today". A new account
 * gets empty lists.
 */
export interface WorkspaceResponse extends WorkspaceData {
  /** The user's date, in their time zone. Every status and "this month" figure is as of this day. */
  today: ISODate;
  profile: {
    id: string;
    displayName: string;
    email?: string;
    timeZone: string;
    baseCurrency: string;
    /** The seeded demonstration account. Only it shows demonstration notes and sample planning content. */
    isDemo: boolean;
  };
  preferences: AccountPreferences;
}

/**
 * Money that needs more precision than minor units, such as AI usage billed in
 * fractions of a cent. The amount is a decimal string (Article 6).
 */
export interface PreciseMoney {
  amount: string;
  currency: string;
}

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== "object" || value === null || !("error" in value)) return false;
  const { error } = value;
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string";
}
