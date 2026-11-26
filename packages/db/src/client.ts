import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool, type PoolConfig } from "pg";

/**
 * Any Drizzle Postgres database or transaction, whatever the driver. The
 * repositories only use this type, so they run unchanged on `pg`, in a
 * transaction, or on the embedded Postgres the tests use.
 */
export type Database = PgDatabase<PgQueryResultHKT>;

export interface Connection {
  db: NodePgDatabase;
  close(): Promise<void>;
}

/**
 * Connects to Postgres with the standard `pg` driver over TCP and TLS. It
 * works with any provider: Neon, Supabase, RDS, Cloud SQL or a local server.
 * Moving providers means changing the URL, nothing in code.
 *
 * Use a pooled URL for the app, and a direct one for migrations.
 */
export function connect(url: string, config: Omit<PoolConfig, "connectionString"> = {}): Connection {
  const pool = new Pool({ connectionString: url, max: 5, ...config });
  return { db: drizzle(pool), close: () => pool.end() };
}
