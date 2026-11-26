/**
 * Conversions between domain records (`@myfinancespace/core/types`) and rows.
 * Domain money is in rupees until Decision 2 is made; rows hold minor units.
 * Optional domain fields are `undefined`, and the matching columns are `null`.
 */
import { fromMinorUnits, toMinorUnits } from "@myfinancespace/core/money";
import type { CurrencyCode, EntityKind, EntityRef } from "@myfinancespace/core/types";
import { StorageError } from "./errors";

/**
 * The currency of records whose domain type has no currency field yet. Every
 * `CurrencyCode` is INR today. When that union grows, those types gain a
 * currency field, which is an additive change.
 */
export const LEDGER_CURRENCY: CurrencyCode = "INR";

export const minor = (amount: number) => toMinorUnits(amount);
export const major = (amountMinor: number) => fromMinorUnits(amountMinor);
export const optMinor = (amount: number | undefined) => (amount === undefined ? null : toMinorUnits(amount));
export const optMajor = (amountMinor: number | null) => (amountMinor === null ? undefined : fromMinorUnits(amountMinor));

/** A number as a decimal string for a numeric column. */
export function decimal(value: number): string {
  if (!Number.isFinite(value)) throw new StorageError("invalid_record", `Not a finite number: ${value}`);
  return String(value);
}
export const optDecimal = (value: number | undefined) => (value === undefined ? null : decimal(value));
export const num = (value: string) => Number(value);
export const optNum = (value: string | null) => (value === null ? undefined : Number(value));

export const opt = <T>(value: T | null): T | undefined => (value === null ? undefined : value);
export const nul = <T>(value: T | undefined): T | null => (value === undefined ? null : value);

/** The record without its `undefined` fields, the way it reads after a JSON round trip. */
export function compact<T extends object>(record: T): T {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as T;
}

/* ── Links (`EntityRef`) ── */

export interface LinkRow {
  linkAccountId: string | null;
  linkCardId: string | null;
  linkLoanId: string | null;
  linkHoldingId: string | null;
  linkAssetId: string | null;
  linkPolicyId: string | null;
  linkGoalId: string | null;
}

const LINK_COLUMNS = {
  account: "linkAccountId",
  card: "linkCardId",
  loan: "linkLoanId",
  holding: "linkHoldingId",
  asset: "linkAssetId",
  policy: "linkPolicyId",
  goal: "linkGoalId",
} as const satisfies Partial<Record<EntityKind, keyof LinkRow>>;

type LinkKind = keyof typeof LINK_COLUMNS;

export function linkToRow(link: EntityRef | undefined): LinkRow {
  const row: LinkRow = {
    linkAccountId: null,
    linkCardId: null,
    linkLoanId: null,
    linkHoldingId: null,
    linkAssetId: null,
    linkPolicyId: null,
    linkGoalId: null,
  };
  if (!link) return row;
  if (!(link.kind in LINK_COLUMNS)) throw new StorageError("invalid_record", `A record can't be linked to a ${link.kind}`);
  row[LINK_COLUMNS[link.kind as LinkKind]] = link.id;
  return row;
}

export function linkFromRow(row: LinkRow): EntityRef | undefined {
  for (const [kind, column] of Object.entries(LINK_COLUMNS) as [LinkKind, keyof LinkRow][]) {
    const id = row[column];
    if (id) return { kind, id };
  }
  return undefined;
}
