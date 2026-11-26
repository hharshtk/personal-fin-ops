/**
 * Ledger reads that combine records: balances, pages of transactions, and
 * bills with their status. Each figure is computed from the records here and
 * never stored (Article 6).
 */
import { and, asc, desc, eq, getTableColumns, gte, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { isSettled, occurrenceStatus, paysBill } from "@myfinancespace/core/occurrences";
import type { CashAccount, ISODate, Occurrence, Transaction } from "@myfinancespace/core/types";
import type { Database } from "../client";
import { StorageError } from "../errors";
import { compact, major } from "../mapping";
import { billOccurrences, commitments, ledgerAccounts, transactions } from "../schema";
import { cashAccountFromRow, transactionMapping } from "./mappings";
import { byPosition } from "./records";

export interface TransactionPageQuery {
  from?: ISODate;
  to?: ISODate;
  /** Transactions on this account, including transfers and payments it received. */
  accountId?: string;
  /** 1 to 500, 100 by default. */
  limit?: number;
  /** `nextCursor` from the previous page. */
  cursor?: string;
}

export interface Page<T> {
  items: T[];
  /** Pass back as `cursor` for the next page. Absent on the last page. */
  nextCursor?: string;
}

const encodeCursor = (t: Pick<Transaction, "date" | "id">) => Buffer.from(JSON.stringify([t.date, t.id])).toString("base64url");

function decodeCursor(cursor: string): { date: ISODate; id: string } {
  try {
    const [date, id] = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown[];
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) {
      return { date, id };
    }
  } catch {
    // fall through
  }
  throw new StorageError("invalid_cursor", "That page cursor is not valid");
}

/** Sum of a ledger account's live transactions from its opening date, seen from one side. */
function sideTotal(side: typeof transactions.accountId | typeof transactions.counterpartyAccountId) {
  return sql`(select coalesce(sum(${transactions.amountMinor}), 0) from ${transactions}
    where ${transactions.userId} = ${ledgerAccounts.userId} and ${side} = ${ledgerAccounts.id}
    and ${transactions.deletedAt} is null and ${transactions.occurredOn} >= ${ledgerAccounts.openingBalanceOn})`;
}

export function ledgerQueries(db: Database) {
  /**
   * Every live ledger account with its balance in minor units: the opening
   * balance plus each live transaction from the opening date on, signed from
   * the account's side (a transfer counts against the sender and for the
   * counterparty, as `amountFor` does in the core).
   */
  function withBalances(userId: string, scope: SQL) {
    return db
      .select({
        ...getTableColumns(ledgerAccounts),
        balanceMinor: sql<string>`${ledgerAccounts.openingBalanceMinor} + ${sideTotal(transactions.accountId)} - ${sideTotal(transactions.counterpartyAccountId)}`.mapWith(Number),
      })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.userId, userId), isNull(ledgerAccounts.deletedAt), scope))
      .orderBy(...byPosition(ledgerAccounts));
  }

  return {
    /** Bank, cash and deposit accounts as the domain shows them, with `balance` computed. */
    async cashAccounts(userId: string): Promise<CashAccount[]> {
      const rows = await withBalances(userId, ne(ledgerAccounts.kind, "credit_card"));
      return rows.map((row) => {
        const { openingBalance: _opening, openingBalanceOn: _on, ...account } = cashAccountFromRow(row);
        return { ...account, balance: major(row.balanceMinor) };
      });
    },

    /** Each card's balance: negative while money is owed. */
    async cardBalances(userId: string): Promise<Record<string, number>> {
      const rows = await withBalances(userId, eq(ledgerAccounts.kind, "credit_card"));
      return Object.fromEntries(rows.map((row) => [row.id, major(row.balanceMinor)]));
    },

    /** What each card owed when its ledger starts, as a positive amount. */
    async cardOpeningOutstanding(userId: string): Promise<Record<string, number>> {
      const rows = await db
        .select({ id: ledgerAccounts.id, openingBalanceMinor: ledgerAccounts.openingBalanceMinor })
        .from(ledgerAccounts)
        .where(and(eq(ledgerAccounts.userId, userId), isNull(ledgerAccounts.deletedAt), eq(ledgerAccounts.kind, "credit_card")))
        .orderBy(...byPosition(ledgerAccounts));
      return Object.fromEntries(rows.map((row) => [row.id, major(-row.openingBalanceMinor) + 0]));
    },

    /** One page of live transactions, newest first. Cursors are stable while rows are added. */
    async transactionPage(userId: string, query: TransactionPageQuery = {}): Promise<Page<Transaction>> {
      const limit = Math.min(500, Math.max(1, Math.floor(query.limit ?? 100)));
      const after = query.cursor ? decodeCursor(query.cursor) : undefined;
      const t = transactions;
      const rows = await db
        .select()
        .from(t)
        .where(
          and(
            eq(t.userId, userId),
            isNull(t.deletedAt),
            query.from ? gte(t.occurredOn, query.from) : undefined,
            query.to ? lte(t.occurredOn, query.to) : undefined,
            query.accountId ? or(eq(t.accountId, query.accountId), eq(t.counterpartyAccountId, query.accountId)) : undefined,
            after ? sql`(${t.occurredOn}, ${t.id}) < (${after.date}::date, ${after.id}::uuid)` : undefined,
          ),
        )
        .orderBy(desc(t.occurredOn), desc(t.id))
        .limit(limit + 1);
      const items = rows.slice(0, limit).map(transactionMapping.fromRow);
      return rows.length > limit ? { items, nextCursor: encodeCursor(items[items.length - 1]) } : { items };
    },

    /**
     * Bills between `from` and `to`, each with its status as of `today` (the
     * user's date, Article 6). A bill is paid by the transactions recorded
     * against it, under the core's rules.
     */
    async occurrences(userId: string, { today, from, to }: { today: ISODate; from?: ISODate; to?: ISODate }): Promise<Occurrence[]> {
      const o = billOccurrences;
      const inRange = and(
        eq(o.userId, userId),
        isNull(o.deletedAt),
        from ? gte(o.dueOn, from) : undefined,
        to ? lte(o.dueOn, to) : undefined,
      );
      const [bills, linked] = await Promise.all([
        db
          .select({ bill: o, kind: commitments.kind, autopay: commitments.autopay, cardId: commitments.linkCardId })
          .from(o)
          .innerJoin(commitments, and(eq(commitments.userId, o.userId), eq(commitments.id, o.commitmentId)))
          .where(and(inRange, isNull(commitments.deletedAt)))
          .orderBy(asc(o.dueOn), asc(commitments.position), asc(o.id)),
        db
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, userId),
              isNull(transactions.deletedAt),
              inArray(transactions.occurrenceId, db.select({ id: o.id }).from(o).where(inRange)),
            ),
          )
          .orderBy(asc(transactions.occurredOn), asc(transactions.id)),
      ]);

      const byBill = new Map<string, (typeof linked)[number][]>();
      for (const row of linked) byBill.set(row.occurrenceId!, [...(byBill.get(row.occurrenceId!) ?? []), row]);

      return bills.map(({ bill, kind, autopay, cardId }) => {
        const payments = (byBill.get(bill.id) ?? []).filter((row) =>
          paysBill(transactionMapping.fromRow(row), { kind, cardId: cardId ?? undefined }),
        );
        const settled = isSettled(
          kind,
          bill.expectedAmountMinor,
          payments.map((row) => -row.amountMinor),
        );
        const last = settled ? payments[payments.length - 1] : undefined;
        return compact({
          id: bill.id,
          commitmentId: bill.commitmentId,
          date: bill.dueOn,
          amount: major(bill.expectedAmountMinor),
          status: occurrenceStatus({ date: bill.dueOn, autopay, settled }, today),
          paidOn: last?.occurredOn,
          txnId: last?.id,
        });
      });
    },
  };
}
