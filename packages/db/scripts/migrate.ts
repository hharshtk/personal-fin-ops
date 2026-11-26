/**
 * Applies the SQL migrations in ./migrations that the database hasn't run yet.
 * Drizzle records what it ran in drizzle.__drizzle_migrations, a table in the
 * same database, so any Postgres can track its own state.
 */
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { connect } from "../src/client";
import { databaseUrl, describe } from "./env";

async function main() {
  const url = databaseUrl("direct");
  const { db, close } = connect(url, { max: 1 });
  try {
    await migrate(db, { migrationsFolder: "./migrations" });
    console.log(`Migrations are up to date on ${describe(url)}.`);
  } finally {
    await close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
