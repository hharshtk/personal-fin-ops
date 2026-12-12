import "server-only";
import { connect, type Connection } from "@myfinancespace/db";
import { createAuth, type Auth } from "@myfinancespace/db/auth";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Add it to apps/web/.env.local (see .env.example) or the deployment's environment.`);
  return value;
}

// One connection pool per server process. Dev reloads re-run this module, so the pool lives on globalThis.
const shared = globalThis as typeof globalThis & { myFinanceSpaceDb?: Connection };

/** The database, for route handlers and services. */
export function getDb() {
  shared.myFinanceSpaceDb ??= connect(required("DATABASE_URL"));
  return shared.myFinanceSpaceDb.db;
}

let auth: Auth | undefined;

/** Sign-in, over the app's database. Created on first use, so builds don't need the secrets. */
export function getAuth(): Auth {
  auth ??= createAuth({
    db: getDb(),
    secret: required("BETTER_AUTH_SECRET"),
    baseURL: required("BETTER_AUTH_URL"),
    trustedOrigins: (process.env.AUTH_TRUSTED_ORIGINS ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  });
  return auth;
}
