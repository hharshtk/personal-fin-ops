/**
 * Loads the demonstration workspace from `@myfinancespace/core/data` into the
 * database for one demo user, through the same repositories the API will use.
 * Every figure is synthetic, like the fixtures it comes from.
 */
import {
  AS_OF,
  ASSETS,
  CARD_REWARDS,
  CARDS,
  CASH_ACCOUNTS,
  CATEGORIES,
  COMMITMENTS,
  DATA_START_DATE,
  EQUITY_MARKET_INPUTS,
  EQUITY_PLANS,
  GOALS,
  HOLDINGS,
  LOANS,
  OCCURRENCES,
  POLICIES,
  PROFILE,
  SIPS,
  STATEMENTS,
  TRANSACTIONS,
  amountFor,
  netWorthHistory,
} from "@myfinancespace/core/data";
import { CARD_OPENING } from "@myfinancespace/core/data/core";
import { hashPassword } from "better-auth/crypto";
import type { EntityRef, EquityActivity, EquityPlan, NetWorthSnapshot } from "@myfinancespace/core/types";
import type { Database } from "../client";
import { newId } from "../ids";
import type { Repositories } from "../repositories";
import { authAccounts } from "../schema";
import type { OccurrenceRecord } from "../repositories/mappings";
import { FixtureIds, namespaceOf } from "./fixture-ids";

import { DEMO_EMAIL, DEMO_PASSWORD } from "../demo";

export { DEMO_EMAIL, DEMO_PASSWORD };

/** The commitment that pays a card's bills. */
export const cardCommitmentOf = (cardId: string) => COMMITMENTS.find((c) => c.kind === "card" && c.link?.id === cardId)!;

/**
 * The fixtures find the payment of a bill by its month. The database records
 * the link: each payment's transaction carries the bill it paid.
 */
export const billPaidBy = new Map(OCCURRENCES.filter((o) => o.txnId).map((o) => [o.txnId!, o.id]));

/** Month-end history before the current month, which is computed rather than stored. */
export function netWorthPast(): NetWorthSnapshot[] {
  return netWorthHistory()
    .slice(0, -1)
    .map(({ month, cash, investments, retirement, realEstate, vehicles, gold, liabilities }) => ({
      month,
      cash,
      investments,
      retirement,
      realEstate,
      vehicles,
      gold,
      liabilities,
    }));
}

/**
 * Replaces any previous demo user and seeds a new one. Run it inside
 * `inTransaction`, so a failure leaves nothing half-written.
 */
export async function seedDemoWorkspace(r: Repositories, db: Database): Promise<{ userId: string; ids: FixtureIds }> {
  const ids = new FixtureIds();
  const ref = <R extends EntityRef>(link: R): R => ({ ...link, id: ids.get(namespaceOf(link.kind), link.id) });

  const previous = await r.users.findByEmail(DEMO_EMAIL);
  if (previous) await r.users.erase(previous.id);

  const { id: userId } = await r.users.create(
    {
      id: newId(),
      displayName: PROFILE.name,
      email: DEMO_EMAIL,
      city: PROFILE.city,
      employer: PROFILE.employer,
      jobTitle: PROFILE.role,
      baseCurrency: PROFILE.currency,
    },
    { fyStartMonth: PROFILE.fyStartMonth === 1 ? 1 : 4 },
  );
  // Signs in like any account: Better Auth's email-and-password row, with its own hash of the password.
  await db.insert(authAccounts).values({
    id: newId(),
    userId,
    providerId: "credential",
    accountId: userId,
    password: await hashPassword(DEMO_PASSWORD),
  });

  await r.categories.createMany(
    userId,
    CATEGORIES.map((c) => ({ ...c, id: ids.get("category", c.id) })),
    { firstPosition: 0 },
  );

  // Goals go in empty first, because accounts and holdings name them. Their allocations come once those exist.
  for (const [position, g] of GOALS.entries()) {
    await r.goals.save(userId, { ...g, id: ids.get("goal", g.id), allocations: [] }, { position });
  }

  // A fixture balance already includes every seeded transaction. The stored
  // opening balance is the balance before them, on the day the ledger starts.
  const seededDelta = (accountId: string) => TRANSACTIONS.reduce((sum, t) => sum + amountFor(t, accountId), 0);
  await r.cashAccounts.createMany(
    userId,
    CASH_ACCOUNTS.map(({ balance, ...a }) => ({
      ...a,
      id: ids.get("ledger", a.id),
      goalId: ids.opt("goal", a.goalId),
      openingBalance: balance - seededDelta(a.id),
      openingBalanceOn: DATA_START_DATE,
    })),
    { firstPosition: 0 },
  );
  await r.cards.createMany(
    userId,
    CARDS.map((c) => ({
      ...c,
      id: ids.get("ledger", c.id),
      autopayFrom: ids.opt("ledger", c.autopayFrom),
      openingBalance: -CARD_OPENING[c.id],
      openingBalanceOn: DATA_START_DATE,
    })),
    { firstPosition: CASH_ACCOUNTS.length },
  );

  // Assets, loans and policies point at one another, so assets go in first and get their links after.
  await r.assets.createMany(
    userId,
    ASSETS.map((a) => ({ ...a, id: ids.get("asset", a.id), loanId: undefined, policyId: undefined })),
    { firstPosition: 0 },
  );
  await r.loans.createMany(
    userId,
    LOANS.map((l) => ({
      ...l,
      id: ids.get("loan", l.id),
      debitAccountId: ids.get("ledger", l.debitAccountId),
      assetId: ids.opt("asset", l.assetId),
    })),
    { firstPosition: 0 },
  );
  await r.policies.createMany(
    userId,
    POLICIES.map((p) => ({ ...p, id: ids.get("policy", p.id), assetId: ids.opt("asset", p.assetId), payFromId: ids.opt("ledger", p.payFromId) })),
    { firstPosition: 0 },
  );
  for (const a of ASSETS.filter((x) => x.loanId || x.policyId)) {
    await r.assets.update(userId, ids.get("asset", a.id), { loanId: ids.opt("loan", a.loanId), policyId: ids.opt("policy", a.policyId) });
  }

  await r.holdings.createMany(
    userId,
    HOLDINGS.map(({ sipId: _sipId, ...h }) => ({ ...h, id: ids.get("holding", h.id), goalId: ids.opt("goal", h.goalId), valuedOn: AS_OF })),
    { firstPosition: 0 },
  );
  await r.sips.createMany(
    userId,
    SIPS.map((s) => ({
      ...s,
      id: ids.get("sip", s.id),
      holdingId: ids.get("holding", s.holdingId),
      debitAccountId: ids.get("ledger", s.debitAccountId),
    })),
  );

  for (const [position, g] of GOALS.entries()) {
    await r.goals.save(
      userId,
      { ...g, id: ids.get("goal", g.id), allocations: g.allocations.map((a) => ({ ref: ref(a.ref), amount: a.amount })) },
      { position },
    );
  }

  await r.commitments.createMany(
    userId,
    COMMITMENTS.map((c) => ({
      ...c,
      id: ids.get("commitment", c.id),
      payFromId: ids.get("ledger", c.payFromId),
      categoryId: ids.get("category", c.categoryId),
      link: c.link && ref(c.link),
    })),
    { firstPosition: 0 },
  );

  // Statements, and one bill per statement. The fixture calendar runs from
  // October 2026 to February 2027; the earlier card bills are the ones the
  // seeded card payments settle. Fixture keys like "c-hdfc-cc@2026-10-28"
  // only look bills up here: stored ids are UUIDs (G2).
  const statementKey = (s: (typeof STATEMENTS)[number]) => `${s.cardId}@${s.date}`;
  await r.statements.createMany(
    userId,
    STATEMENTS.map((s) => ({ ...s, id: ids.get("statement", statementKey(s)), cardId: ids.get("ledger", s.cardId) })),
  );
  const bills = new Map<string, OccurrenceRecord>(
    OCCURRENCES.map((o) => [
      o.id,
      { id: ids.get("occurrence", o.id), commitmentId: ids.get("commitment", o.commitmentId), date: o.date, amount: o.amount },
    ]),
  );
  for (const s of STATEMENTS) {
    const commitment = cardCommitmentOf(s.cardId);
    const key = `${commitment.id}@${s.due}`;
    const bill = bills.get(key) ?? {
      id: ids.get("occurrence", key),
      commitmentId: ids.get("commitment", commitment.id),
      date: s.due,
      amount: s.amount,
    };
    bills.set(key, { ...bill, statementId: ids.get("statement", statementKey(s)) });
  }
  await r.occurrences.createMany(userId, [...bills.values()]);

  await r.transactions.createMany(
    userId,
    TRANSACTIONS.map((t) => {
      const bill = t.occurrenceId ?? billPaidBy.get(t.id);
      return {
        ...t,
        id: ids.get("transaction", t.id),
        accountId: ids.get("ledger", t.accountId),
        counterpartyId: ids.opt("ledger", t.counterpartyId),
        categoryId: ids.get("category", t.categoryId),
        commitmentId: ids.opt("commitment", t.commitmentId),
        occurrenceId: ids.opt("occurrence", bill),
        link: t.link && ref(t.link),
      };
    }),
  );

  // Fixture tranche, purchase-date and activity ids are only unique within a plan.
  for (const [position, p] of EQUITY_PLANS.entries()) {
    const child = (kind: string, id: string) => ids.get(`equity-${kind}`, `${p.id}/${id}`, id);
    const activity = p.activity.map((a): EquityActivity => {
      const id = child("activity", a.id);
      if (a.kind === "exercise") return { ...a, id, trancheId: child("tranche", a.trancheId) };
      if (a.kind === "purchase") return { ...a, id, purchaseDateId: child("purchase-date", a.purchaseDateId) };
      return { ...a, id };
    });
    const id = ids.get("equity-plan", p.id);
    const plan: EquityPlan =
      p.kind === "esop"
        ? { ...p, id, tranches: p.tranches.map((t) => ({ ...t, id: child("tranche", t.id) })), activity: activity as typeof p.activity }
        : {
            ...p,
            id,
            purchaseDates: p.purchaseDates.map((d) => ({ ...d, id: child("purchase-date", d.id) })),
            activity: activity as typeof p.activity,
          };
    await r.equityPlans.save(userId, plan, { position });
  }
  for (const input of EQUITY_MARKET_INPUTS) await r.equityMarketInputs.save(userId, input);

  await r.cardRewards.createMany(
    userId,
    Object.entries(CARD_REWARDS).flatMap(([cardId, programme]) => (programme ? [{ ...programme, id: newId(), cardId: ids.get("ledger", cardId) }] : [])),
  );
  await r.netWorthSnapshots.createMany(
    userId,
    netWorthPast().map((s) => ({ ...s, id: newId() })),
  );

  return { userId, ids };
}
