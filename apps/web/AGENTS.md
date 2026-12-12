<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Web app

Part of the MyFinanceSpace monorepo. Read the [root AGENTS.md](../../AGENTS.md) and [CONSTITUTION.md](../../CONSTITUTION.md) first.

- Money, status, date and validation logic goes in `packages/core` (`@myfinancespace/core`), not in a component here (Article 2). The iOS and Android apps import the same core.
- `@/` imports resolve to `apps/web/src/`. Import the core by package name, for example `@myfinancespace/core/format`.
- Every capability the web app gets from the server must also be reachable through `/api/v1` (Article 4), because the mobile apps can only use that door.
- Every `/api/v1` route handler starts with `requireUser(request)` from `@/server/api`, which accepts the session cookie or a bearer token, and returns errors with `apiError`. Only the sign-in endpoints under `/api/v1/auth` are open.
- Screens read records and figures through `useWorkspace()` and `useAccount()` from `@/components/workspace/data`, never from `@myfinancespace/core/data` (the lint rejects it). Every screen must render on an empty workspace, so a new account sees empty states, not errors or demo figures. An empty state offers to add the first record (`AddButton`).
- Screens change records only through the command hooks in `@/components/workspace/state` (`useRecords`, `useLedger`, `useEmployeeEquity`, `usePrefs`), which send commands to `/api/v1` and show the change at once. Never keep an edit to a record in component state: it would vanish on reload and never reach the other devices. A new kind of record gets a `FormSpec` in `@/components/records/specs.ts`, with its validation in `@myfinancespace/core/records`.
- A new workspace page exports `instant = false`, like the others: its screen renders in the browser from the loaded workspace, so Next.js instant-navigation validation can't render it on the server and would report it as a dropped segment. The sign-in pages render on the server and stay validated.
- Code in `src/server/` is server-only. Reach the database and sign-in through `getDb()` and `getAuth()` there, never by creating another pool.
