/**
 * Reads the seeded workspace back through the repositories and compares it,
 * field by field, with the fixtures it came from. An empty result means the
 * schema stores every record without loss, and the database computes the same
 * balances and bill statuses as the core does on fixtures.
 */
import { isDeepStrictEqual } from "node:util";
import {
  AS_OF,
  ASSETS,
  CARD_REWARDS,
  CARDS,
  CASH_ACCOUNTS,
  CATEGORIES,
  COMMITMENTS,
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
  DEMO_DATA,
  cardStatus,
} from "@myfinancespace/core/data";
import { DEFAULT_ACCOUNT_PREFERENCES } from "@myfinancespace/core/preferences";
import type { Repositories } from "../repositories";
import { DEMO_EMAIL, billPaidBy, cardCommitmentOf, netWorthPast } from "./demo";
import { toFixtureIds, type FixtureIds } from "./fixture-ids";

/** As it would cross the API: JSON has no `undefined` (Article 3). */
const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

function firstDifference(actual: unknown, expected: unknown, path = ""): string {
  if (Array.isArray(actual) && Array.isArray(expected)) {
    if (actual.length !== expected.length) return `${path || "list"} has ${actual.length} items, expected ${expected.length}`;
    for (let i = 0; i < actual.length; i++) {
      if (!isDeepStrictEqual(actual[i], expected[i])) return firstDifference(actual[i], expected[i], `${path}[${i}]`);
    }
  }
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
    for (const key of keys) {
      const a = (actual as Record<string, unknown>)[key];
      const e = (expected as Record<string, unknown>)[key];
      if (!isDeepStrictEqual(a, e)) return firstDifference(a, e, `${path}.${key}`);
    }
  }
  return `${path || "value"} is ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`;
}

const byKey = <T>(list: readonly T[], key: (item: T) => string) => [...list].sort((a, b) => key(a).localeCompare(key(b)));

export async function verifyDemoWorkspace(r: Repositories, userId: string, ids: FixtureIds): Promise<string[]> {
  const stored = await r.workspace.load(userId, { today: AS_OF });
  const ws = toFixtureIds(stored, ids.fixtureIdOf);
  const problems: string[] = [];
  const check = (what: string, actual: unknown, expected: unknown) => {
    const a = asJson(actual);
    const e = asJson(expected);
    if (!isDeepStrictEqual(a, e)) problems.push(`${what}: ${firstDifference(a, e)}`);
  };

  const { id: _id, ...profile } = ws.profile;
  check("profile", profile, {
    displayName: PROFILE.name,
    email: DEMO_EMAIL,
    city: PROFILE.city,
    employer: PROFILE.employer,
    jobTitle: PROFILE.role,
    baseCurrency: PROFILE.currency,
    timeZone: "Asia/Kolkata",
  });
  check("preferences", ws.preferences, DEFAULT_ACCOUNT_PREFERENCES);
  check("categories", ws.categories, CATEGORIES);
  check("cash accounts and their balances", ws.cashAccounts, CASH_ACCOUNTS);
  check("cards", ws.cards, CARDS);
  check("opening balances", ws.openingBalances, DEMO_DATA.openingBalances);
  check("loans", ws.loans, LOANS);
  check(
    "holdings",
    ws.holdings,
    HOLDINGS.map((h) => ({ ...h, valuedOn: AS_OF })),
  );
  check("SIPs", byKey(ws.sips, (s) => s.id), byKey(SIPS, (s) => s.id));
  check("assets", ws.assets, ASSETS);
  check("policies", ws.policies, POLICIES);
  check("goals", ws.goals, GOALS);
  check("commitments", ws.commitments, COMMITMENTS);

  const expectedTransactions = TRANSACTIONS.map((t) => ({ ...t, occurrenceId: t.occurrenceId ?? billPaidBy.get(t.id) }));
  check("transactions", byKey(ws.transactions, (t) => t.id), byKey(expectedTransactions, (t) => t.id));
  check(
    "transaction order",
    ws.transactions.map((t) => t.date),
    [...TRANSACTIONS].map((t) => t.date).sort().reverse(),
  );

  check(
    "card statements",
    byKey(
      ws.statements.map(({ id: _statementId, ...s }) => s),
      (s) => `${s.cardId}@${s.date}`,
    ),
    byKey(STATEMENTS, (s) => `${s.cardId}@${s.date}`),
  );

  // Bills in the fixture calendar, with statuses derived from linked payments.
  const calendar = new Set(OCCURRENCES.map((o) => o.id));
  check(
    "bills and their status",
    byKey(
      ws.occurrences.filter((o) => calendar.has(o.id)),
      (o) => o.id,
    ),
    byKey(OCCURRENCES, (o) => o.id),
  );
  // Card bills before the calendar exist so their payments have a bill to settle. All were paid.
  const earlierCardBills = STATEMENTS.map((s) => `${cardCommitmentOf(s.cardId).id}@${s.due}`).filter((key) => !calendar.has(key));
  check(
    "earlier card bills",
    byKey(
      ws.occurrences.filter((o) => !calendar.has(o.id)).map((o) => ({ id: o.id, status: o.status })),
      (o) => o.id,
    ),
    byKey(
      earlierCardBills.map((id) => ({ id, status: "paid" })),
      (o) => o.id,
    ),
  );

  const cardBalances = toFixtureIds(await r.cards.balances(userId), ids.fixtureIdOf);
  check("card balances", cardBalances, Object.fromEntries(CARDS.map((c) => [c.id, -cardStatus(c.id).outstanding])));

  check("equity plans", ws.equityPlans, EQUITY_PLANS);
  const inputKey = (i: { kind: string; key: string; date: string }) => `${i.kind}|${i.key}|${i.date}`;
  check("equity market inputs", byKey(ws.equityMarketInputs, inputKey), byKey(EQUITY_MARKET_INPUTS, inputKey));
  check("card rewards", ws.cardRewards, CARD_REWARDS);
  check("net worth history", ws.netWorthHistory, netWorthPast());
  return problems;
}
