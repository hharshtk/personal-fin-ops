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
import type { EsopGrant, Transaction } from "@myfinancespace/core/types";
import { StorageError } from "../src/errors";
import { newId } from "../src/ids";
import { createRepositories, inTransaction } from "../src/repositories";
import { equityVestingTranches, transactions } from "../src/schema";
import { seedDemoWorkspace } from "../src/seed/demo";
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

  const { userId, ids } = await inTransaction(db, seedDemoWorkspace);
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
