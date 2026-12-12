/**
 * When a bill counts as paid, and what status it shows (CONSTITUTION.md,
 * Article 2). Pure: "today" is a parameter, and the caller says which payments
 * were recorded against the bill. The fixtures and the database both use these
 * rules, so a bill reads the same whichever one it came from.
 */
import { addMonths, monthsBetween } from "./format";
import type { Commitment, CommitmentKind, ISODate, OccurrenceStatus, Transaction } from "./types";

/**
 * Whether a transaction recorded against a bill (`occurrenceId`) pays it. It
 * must take money out. A card bill only counts cleared payments to that card.
 */
export function paysBill(
  t: Pick<Transaction, "amount" | "type" | "status" | "counterpartyId">,
  bill: { kind: CommitmentKind; cardId?: string },
): boolean {
  if (t.amount >= 0) return false;
  if (bill.kind !== "card") return true;
  return t.counterpartyId === bill.cardId && t.status === "cleared" && (t.type === "card_payment" || t.type === "transfer");
}

/**
 * Whether the payments recorded against a bill settle it. A card bill settles
 * once its payments cover the statement. Any other bill settles as soon as one
 * payment is recorded against it. `expected` and `payments` share one unit.
 */
export function isSettled(kind: CommitmentKind, expected: number, payments: readonly number[]): boolean {
  if (kind !== "card") return payments.length > 0;
  return payments.length > 0 && payments.reduce((sum, amount) => sum + amount, 0) >= expected;
}

/** A card statement: paid once nothing remains on it, overdue after its due date, else due. */
export function statementStatus(s: { remaining: number; due: ISODate }, today: ISODate): "paid" | "overdue" | "due" {
  if (s.remaining === 0) return "paid";
  return s.due < today ? "overdue" : "due";
}

/** Paid once settled; otherwise overdue after its date, else due or, on autopay, scheduled. */
export function occurrenceStatus(
  { date, autopay, settled }: { date: ISODate; autopay: boolean; settled: boolean },
  today: ISODate,
): OccurrenceStatus {
  if (settled) return "paid";
  if (date < today) return "overdue";
  return autopay ? "scheduled" : "due";
}

/** Months between one bill and the next. */
export const CADENCE_MONTHS: Record<Commitment["cadence"], number> = { Monthly: 1, "Bi-monthly": 2, Quarterly: 3, Yearly: 12 };

/**
 * The dates a commitment's bills fall due between `from` and `to`, inclusive:
 * `startsOn`, then every `cadence` on `day`, clamped to the end of shorter
 * months. A commitment without `startsOn` schedules nothing, and neither does
 * a card: its bills come from its statements.
 */
export function scheduledDueDates(c: Pick<Commitment, "kind" | "cadence" | "day" | "startsOn">, from: ISODate, to: ISODate): ISODate[] {
  if (!c.startsOn || c.kind === "card" || c.startsOn > to) return [];
  const step = CADENCE_MONTHS[c.cadence] ?? 1;
  const span = Math.max(0, monthsBetween(c.startsOn, to)) + step;
  const dates: ISODate[] = [];
  for (let n = 0; n <= span; n += step) {
    const date = n === 0 ? c.startsOn : addMonths(c.startsOn, n, c.day);
    if (date > to) break;
    if (date >= from) dates.push(date);
  }
  return dates;
}
