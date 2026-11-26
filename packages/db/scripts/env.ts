import { existsSync } from "node:fs";

/**
 * The database URL for a script. Local runs read packages/db/.env, and
 * deployments and CI set the variables directly. Any Postgres URL works.
 */
export function databaseUrl(kind: "app" | "direct"): string {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const url = (kind === "direct" && process.env.DATABASE_DIRECT_URL) || process.env.DATABASE_URL;
  if (!url) {
    throw new Error("Set DATABASE_URL, and optionally DATABASE_DIRECT_URL, in packages/db/.env or the environment. See packages/db/.env.example.");
  }
  return url;
}

/** Host and database name only, for logs: never the password. */
export function describe(url: string): string {
  const { hostname, pathname } = new URL(url);
  return `${hostname}${pathname}`;
}
