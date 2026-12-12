## Database package

`@myfinancespace/db` is the Postgres storage behind `/api/v1`: the Drizzle schema, the SQL migrations, and repositories for every record. It is part of the MyFinanceSpace monorepo. Read the [root AGENTS.md](../../AGENTS.md) and [CONSTITUTION.md](../../CONSTITUTION.md) first, especially Articles 5 to 7 and Decision 4.

## Stay provider-neutral

The database runs on Neon today and must move to any other Postgres by changing `DATABASE_URL` alone.

- Talk to Postgres only through `drizzle-orm/node-postgres` and the `pg` driver. `eslint.config.mjs` rejects provider SDKs and drivers (`@neondatabase/*`, `@supabase/*`, `@vercel/postgres` and others).
- Use standard Postgres 14+ SQL only. No extensions, and no provider features such as Neon branching or Supabase RLS helpers in code.
- `npm run test` runs everything on PGlite, an embedded stock Postgres. If it passes there and `npm run seed` passes on the real database, nothing depends on the provider.

## Changing the schema

1. Edit `src/schema.ts`.
2. Run `npm run generate -- --name <what_changed>` to write a new SQL migration into `migrations/`. Read the SQL before committing it.
3. Run `npm run test`, then `npm run migrate` and `npm run seed` against the database.

- Never edit or delete a migration that has been applied anywhere. Fix forward with a new one.
- Contracts only grow (Article 5). A new column is nullable or has a default. Rename by adding the new column, copying the data, and dropping the old one in a later release.
- Codes stay `text` columns, never Postgres enums, so a new value needs no migration.

## Conventions every table follows

- `id` is a `uuid` the client supplies (UUIDv7, Article 6), so a retried create is a no-op. Server-created rows use `newId()`.
- `user_id` is on every row. A reference to another record is a composite foreign key on `(user_id, <id>)`, built with `sameUser()` in the schema, so records can't point across users.
- `created_at`, `updated_at` and `deleted_at` are on every record. Deletes are soft; only `users.erase` deletes for real.
- Money is `bigint` minor units in a `*_minor` column, next to a `currency` column. Convert only through `toMinorUnits` and `fromMinorUnits` in `@myfinancespace/core/money`. Unit counts, prices and equity figures are `numeric(20, 8)`.
- Never store a derived figure: balances, card outstanding, loan outstanding, net worth and bill status are computed when read (`src/repositories/ledger.ts`). Rules such as "a bill is paid when" live in the core (`@myfinancespace/core/occurrences`), and the repositories call them.

## Sign-in

`src/auth.ts` (`createAuth`) configures Better Auth over this package's tables (Decision 5). Its user is `users`, with `name` mapped to `display_name`, and its sessions, sign-in accounts and verification codes live in `auth_sessions`, `auth_accounts` and `auth_verifications`. Those three are sign-in state, not records: Better Auth creates and deletes their rows, and they don't soft-delete or sync. Add a provider such as Google as a `socialProviders` entry there, never as new tables. `createAuth` reads no environment variables: the app passes the database, secret and URLs in.

## Repositories

- Every operation takes the `userId` it acts for, and reads only that user's live rows.
- Command names follow the API (Article 3): `transactions.create`, `equityPlans.save`.
- Repositories store what they are given. Validation runs first in the service layer, using the core's validators (Article 3).
- Return domain types from `@myfinancespace/core/types`. Rows, `Date` objects and minor units never leave this package.
