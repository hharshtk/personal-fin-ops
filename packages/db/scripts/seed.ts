/**
 * Replaces the demo user's workspace with the fixtures, then reads it back and
 * checks it against them. Only the demo user (demo@example.com) is touched.
 */
import { sql } from "drizzle-orm";
import { connect } from "../src/client";
import { createRepositories } from "../src/repositories";
import { DEMO_EMAIL, DEMO_PASSWORD, seedDemoWorkspace } from "../src/seed/demo";
import { verifyDemoWorkspace } from "../src/seed/verify";
import { databaseUrl, describe } from "./env";

const TABLES = [
  "categories",
  "ledger_accounts",
  "loans",
  "holdings",
  "sips",
  "physical_assets",
  "insurance_policies",
  "goals",
  "goal_allocations",
  "commitments",
  "card_statements",
  "bill_occurrences",
  "transactions",
  "net_worth_snapshots",
  "card_rewards",
  "equity_plans",
  "equity_vesting_tranches",
  "equity_purchase_dates",
  "equity_activities",
  "equity_market_inputs",
];

async function main() {
  const url = databaseUrl("app");
  const { db, close } = connect(url);
  try {
    const started = Date.now();
    const { userId, ids } = await db.transaction((tx) => seedDemoWorkspace(createRepositories(tx), tx));
    const seconds = ((Date.now() - started) / 1000).toFixed(1);

    const counts = await db.execute<{ table: string; rows: number }>(
      sql.raw(TABLES.map((t) => `select '${t}' as table, count(*)::int as rows from ${t} where user_id = '${userId}'`).join(" union all ")),
    );
    console.log(`Seeded the demo workspace on ${describe(url)} in ${seconds}s (user ${userId}):`);
    for (const { table, rows } of counts.rows) console.log(`  ${table.padEnd(24)} ${rows}`);

    const problems = await verifyDemoWorkspace(createRepositories(db), userId, ids);
    if (problems.length) {
      console.error(`\nThe stored workspace differs from the fixtures in ${problems.length} place(s):`);
      for (const p of problems) console.error(`  - ${p}`);
      process.exitCode = 1;
    } else {
      console.log("\nRead back through the repositories, it matches the fixtures exactly, balances and bill statuses included.");
      console.log(`Sign in as ${DEMO_EMAIL} with the password "${DEMO_PASSWORD}" to see it.`);
    }
  } finally {
    await close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
