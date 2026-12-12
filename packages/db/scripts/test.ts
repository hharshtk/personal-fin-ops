/**
 * Runs the migrations and the repositories against PGlite, an embedded build
 * of stock Postgres. Nothing here knows about Neon. If this passes and the same
 * seed passes on Neon, the code depends on Postgres, not on a provider.
 */
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { AS_OF } from "@myfinancespace/core/data";
import type { Commitment, EsopGrant, Transaction } from "@myfinancespace/core/types";
import { DEFAULT_ACCOUNT_PREFERENCES } from "@myfinancespace/core/preferences";
import { createAuth } from "../src/auth";
import { StorageError } from "../src/errors";
import { newId } from "../src/ids";
import { createRepositories } from "../src/repositories";
import { authAccounts, authSessions, equityVestingTranches, transactions } from "../src/schema";
import { DEMO_EMAIL, DEMO_PASSWORD, seedDemoWorkspace } from "../src/seed/demo";
import { verifyDemoWorkspace } from "../src/seed/verify";

const pgCode = (error: unknown): string | undefined =>
  (error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code;

const storageCode = (code: StorageError["code"]) => (error: unknown) => error instanceof StorageError && error.code === code;

let passed = 0;
async function step(name: string, run: () => Promise<void>) {
  await run();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

async function main() {
  const client = new PGlite();
  const db = drizzle(client);
  const r = createRepositories(db);
  const { rows } = await client.query<{ version: string }>("select version()");
  console.log(`Testing on ${rows[0].version.split(" (")[0]} (PGlite)\n`);

  await step("the migrations apply to an empty database", async () => {
    await migrate(db, { migrationsFolder: "./migrations" });
  });

  const { userId, ids } = await db.transaction((tx) => seedDemoWorkspace(createRepositories(tx), tx));
  await step("the demo workspace seeds and reads back exactly as the fixtures", async () => {
    assert.deepEqual(await verifyDemoWorkspace(r, userId, ids), []);
  });

  const hdfc = ids.get("ledger", "hdfc-sb");
  const balance = async (accountId: string) => (await r.cashAccounts.listWithBalances(userId)).find((a) => a.id === accountId)!.balance;
  const spend: Transaction = {
    id: newId(),
    date: AS_OF,
    description: "Test spend",
    amount: -1000,
    type: "expense",
    categoryId: ids.get("category", "groceries"),
    accountId: hdfc,
    method: "UPI",
    source: "manual",
    status: "cleared",
  };

  await step("a retried create returns the stored record and adds nothing", async () => {
    const before = await balance(hdfc);
    const first = await r.transactions.create(userId, spend);
    const retry = await r.transactions.create(userId, { ...spend, amount: -99999 });
    assert.deepEqual(retry, first);
    assert.equal(await balance(hdfc), before - 1000);
  });

  await step("delete and restore take the transaction out of the balance and back", async () => {
    const withSpend = await balance(hdfc);
    await r.transactions.delete(userId, spend.id);
    assert.equal(await balance(hdfc), withSpend + 1000);
    assert.equal(await r.transactions.get(userId, spend.id), undefined);
    await r.transactions.restore(userId, spend.id);
    assert.equal(await balance(hdfc), withSpend);
  });

  await step("an update changes the record and moves updated_at", async () => {
    const stamp = async () =>
      (await db.select({ at: transactions.updatedAt }).from(transactions).where(eq(transactions.id, spend.id)))[0].at.getTime();
    const before = await stamp();
    const updated = await r.transactions.update(userId, spend.id, { description: "Edited spend" });
    assert.equal(updated.description, "Edited spend");
    assert.ok((await stamp()) > before);
  });

  await step("pages cover the ledger once, newest first, and reject a forged cursor", async () => {
    const all = await r.transactions.list(userId);
    const paged: Transaction[] = [];
    let cursor: string | undefined;
    do {
      const page = await r.transactions.page(userId, { limit: 37, cursor });
      paged.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    assert.deepEqual(
      paged.map((t) => t.id),
      all.map((t) => t.id),
    );
    const onCard = await r.transactions.page(userId, { accountId: ids.get("ledger", "hdfc-cc"), limit: 500 });
    assert.equal(onCard.items.length, all.filter((t) => t.accountId === ids.get("ledger", "hdfc-cc") || t.counterpartyId === ids.get("ledger", "hdfc-cc")).length);
    await assert.rejects(r.transactions.page(userId, { cursor: "bm90LWEtY3Vyc29y" }), storageCode("invalid_cursor"));
  });

  await step("paying a bill marks it paid, and deleting the payment makes it overdue again", async () => {
    const billId = ids.get("occurrence", "c-bescom@2026-11-20");
    const status = async () => (await r.occurrences.listWithStatus(userId, { today: AS_OF })).find((o) => o.id === billId)!;
    assert.equal((await status()).status, "overdue");
    const payment = await r.transactions.create(userId, {
      ...spend,
      id: newId(),
      description: "BESCOM electricity",
      amount: -2214,
      accountId: ids.get("ledger", "icici-sb"),
      categoryId: ids.get("category", "utilities"),
      commitmentId: ids.get("commitment", "c-bescom"),
      occurrenceId: billId,
    });
    const paid = await status();
    assert.deepEqual([paid.status, paid.paidOn, paid.txnId], ["paid", AS_OF, payment.id]);
    await r.transactions.delete(userId, payment.id);
    assert.equal((await status()).status, "overdue");
  });

  const other = await r.users.create({ id: newId(), displayName: "Second user" });
  await step("one user can't read, reuse or point at another user's records", async () => {
    assert.equal(await r.transactions.get(other.id, spend.id), undefined);
    await assert.rejects(r.transactions.create(other.id, spend), storageCode("id_conflict"));
    await assert.rejects(r.transactions.update(other.id, spend.id, { amount: -1 }), storageCode("not_found"));
    await assert.rejects(r.transactions.create(other.id, { ...spend, id: newId() }), (e) => pgCode(e) === "23503");
  });

  await step("saving an equity plan replaces its tranches and activity", async () => {
    const planId = ids.get("equity-plan", "samved-esop-2023");
    const plan = (await r.equityPlans.get(userId, planId)) as EsopGrant;
    const dropped = plan.tranches[3];
    const edited: EsopGrant = {
      ...plan,
      name: "2023 option grant (edited)",
      tranches: [...plan.tranches.slice(0, 3), { id: newId(), vestsOn: "2028-12-01", expiresOn: "2030-12-01", options: 70 }],
      activity: plan.activity.filter((a) => a.kind !== "sale"),
    };
    await r.equityPlans.save(userId, edited);
    assert.deepEqual(await r.equityPlans.get(userId, planId), edited);
    const [row] = await db.select().from(equityVestingTranches).where(eq(equityVestingTranches.id, dropped.id));
    assert.ok(row.deletedAt, "a removed tranche is soft-deleted, so other devices learn about it");
  });

  await step("saving a goal replaces what is earmarked for it", async () => {
    const goal = (await r.goals.get(userId, ids.get("goal", "g-japan")))!;
    const edited = { ...goal, allocations: [...goal.allocations, { ref: { kind: "account" as const, id: hdfc }, amount: 5000 }] };
    await r.goals.save(userId, edited);
    assert.deepEqual(await r.goals.get(userId, goal.id), edited);
  });

  await step("preferences update and read back", async () => {
    const prefs = await r.users.preferences.update(userId, { numberSystem: "international", billReminderDays: 3 });
    assert.equal(prefs.numberSystem, "international");
    assert.deepEqual(await r.users.preferences.get(userId), prefs);
  });

  await step("a commitment with a first due date schedules its bills once, and rescheduling follows its new terms", async () => {
    const rent: Commitment = {
      id: newId(),
      name: "Flat rent",
      kind: "household",
      amount: 25000,
      variable: false,
      cadence: "Monthly",
      day: 31,
      payFromId: hdfc,
      autopay: false,
      categoryId: ids.get("category", "groceries"),
      startsOn: "2026-10-31",
    };
    assert.deepEqual(await r.commitments.create(userId, rent), rent);
    const window = { from: "2026-10-01", to: "2027-01-31" };
    const bills = async () =>
      (await r.occurrences.listWithStatus(userId, { today: AS_OF, ...window })).filter((o) => o.commitmentId === rent.id);
    assert.equal(await r.occurrences.schedule(userId, window), 4);
    assert.equal(await r.occurrences.schedule(userId, window), 0, "a second run creates nothing");
    assert.deepEqual(
      (await bills()).map((o) => [o.date, o.amount]),
      [
        ["2026-10-31", 25000],
        ["2026-11-30", 25000],
        ["2026-12-31", 25000],
        ["2027-01-31", 25000],
      ],
    );
    const october = (await bills())[0];
    await r.transactions.create(userId, { ...spend, id: newId(), amount: -25000, occurrenceId: october.id, commitmentId: rent.id });
    assert.equal((await bills())[0].status, "paid");

    // The rent goes up: unpaid bills from today follow the new amount, and the paid one stays.
    const reschedule = async (patch: Partial<Commitment>) => {
      await r.commitments.update(userId, rent.id, patch);
      await r.occurrences.unschedule(userId, rent.id, { from: AS_OF });
      await r.occurrences.schedule(userId, window);
      return (await bills()).map((o) => [o.date, o.amount, o.status]);
    };
    assert.deepEqual(await reschedule({ amount: 27000 }), [
      ["2026-10-31", 25000, "paid"],
      ["2026-11-30", 27000, "due"],
      ["2026-12-31", 27000, "due"],
      ["2027-01-31", 27000, "due"],
    ]);
    // Moving the first due date later withdraws the unpaid bills before it.
    assert.deepEqual(await reschedule({ startsOn: "2026-12-05", day: 5 }), [
      ["2026-10-31", 25000, "paid"],
      ["2026-12-05", 27000, "due"],
      ["2027-01-05", 27000, "due"],
    ]);
  });

  const auth = createAuth({ db, secret: "test-secret-that-is-at-least-32-characters", baseURL: "http://localhost:4000" });
  const bearer = (token: string) => new Headers({ authorization: `Bearer ${token}` });
  const apiStatus = (status: string) => (error: unknown) => (error as { status?: string }).status === status;
  let tester = "";
  await step("sign-up takes any email and a 3-character password, and sets up the account", async () => {
    const { user, token } = await auth.api.signUpEmail({ body: { email: "Tester@Example.com", password: "123", name: "" } });
    tester = user.id;
    assert.match(user.id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, "a UUIDv7");
    assert.equal(user.email, "tester@example.com");
    assert.equal(user.name, "tester", "a blank name becomes the part of the email before the @");
    assert.ok(token, "sign-up signs the user in");
    assert.deepEqual(await r.users.preferences.get(user.id), DEFAULT_ACCOUNT_PREFERENCES);
    assert.equal((await r.users.get(user.id))?.displayName, "tester");
  });

  await step("sign-up refuses an email that already has an account", async () => {
    await assert.rejects(auth.api.signUpEmail({ body: { email: "tester@example.com", password: "456", name: "Again" } }), apiStatus("UNPROCESSABLE_ENTITY"));
  });

  await step("sign-in checks the password and issues a bearer token that sign-out revokes", async () => {
    await assert.rejects(auth.api.signInEmail({ body: { email: "tester@example.com", password: "wrong" } }), apiStatus("UNAUTHORIZED"));
    const { token } = await auth.api.signInEmail({ body: { email: "tester@example.com", password: "123" } });
    const session = await auth.api.getSession({ headers: bearer(token) });
    assert.equal(session?.user.id, tester);
    await auth.api.signOut({ headers: bearer(token) });
    assert.equal(await auth.api.getSession({ headers: bearer(token) }), null);
  });

  await step("the demo account signs in with its development password", async () => {
    const { user } = await auth.api.signInEmail({ body: { email: DEMO_EMAIL, password: DEMO_PASSWORD } });
    assert.equal(user.id, userId);
  });

  await step("erasing a signed-up user removes their sign-in records too", async () => {
    await r.users.erase(tester);
    assert.equal((await db.select().from(authSessions).where(eq(authSessions.userId, tester))).length, 0);
    assert.equal((await db.select().from(authAccounts).where(eq(authAccounts.userId, tester))).length, 0);
  });

  await step("erasing a user removes everything they own and nothing else", async () => {
    const owned = async (id: string) => {
      const counts = await client.query<{ n: number }>(
        `select sum(n)::int as n from (${
          (
            await client.query<{ table_name: string }>(
              "select table_name from information_schema.columns where table_schema = 'public' and column_name = 'user_id'",
            )
          ).rows
            .map((t) => `select count(*) as n from "${t.table_name}" where user_id = '${id}'`)
            .join(" union all ")
        }) counts`,
      );
      return counts.rows[0].n;
    };
    const before = await owned(userId);
    assert.ok(before > 0);
    await r.users.erase(userId);
    assert.equal(await owned(userId), 0);
    assert.ok(await r.users.get(other.id));
    console.log(`    (${before} rows erased)`);
  });

  await client.close();
  console.log(`\n${passed} checks passed.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
