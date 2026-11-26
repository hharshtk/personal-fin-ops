/**
 * When a bill counts as paid, and what status it shows (CONSTITUTION.md,
 * Article 2). Pure: "today" is a parameter, and the caller says which payments
 * were recorded against the bill. The fixtures and the database both use these
 * rules, so a bill reads the same whichever one it came from.
 */
import type { CommitmentKind, ISODate, OccurrenceStatus, Transaction } from "./types";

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

/** Paid once settled; otherwise overdue after its date, else due or, on autopay, scheduled. */
export function occurrenceStatus(
  { date, autopay, settled }: { date: ISODate; autopay: boolean; settled: boolean },
  today: ISODate,
): OccurrenceStatus {
  if (settled) return "paid";
  if (date < today) return "overdue";
  return autopay ? "scheduled" : "due";
}
