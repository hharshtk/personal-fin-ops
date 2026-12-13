# MyFinanceSpace (personal-fin-ops)

A personal finance workstation: one connected workspace for cash, spending, investments, loans, net worth, goals, bills and insurance. It ships as a web app and as iOS and Android apps that share one domain core. Each signed-in account sees only its own records, and a new account starts empty. The seeded demo account holds a synthetic workspace, dated up to **22 Nov 2026**. Edits on screen last until you reload (CONSTITUTION.md, G16).

## Repository layout

An npm-workspaces monorepo. Install and run everything from the repo root.

| Path | What it is |
|---|---|
| `apps/web/` | The Next.js web app. It also serves the HTTP API under `/api/v1`. |
| `apps/mobile/` | The Expo (React Native) app. One TypeScript codebase builds both the Android and the iOS app. |
| `packages/core/` | `@myfinancespace/core`: types, rules, calculations and formatting in plain TypeScript. Both apps import it, so the web and the phone always show the same figures. |
| `packages/tokens/` | `@myfinancespace/tokens`: colours, type sizes, radii and spacing. `tokens.json` generates the web CSS and the mobile app's values. |
| `packages/db/` | `@myfinancespace/db`: the Postgres schema, migrations and repositories behind the API. Server-only, and works with any Postgres provider. |

```bash
npm install          # once, from the repo root: installs every app and package
npm run dev          # web app at http://localhost:4000 (PORT comes from apps/web/.env)
npm run typecheck    # every workspace
npm run lint         # every workspace
npm run build        # production build of the web app
npm run tokens       # rebuild the design-token outputs after editing packages/tokens/tokens.json
npm run db:migrate   # apply pending database migrations (needs packages/db/.env)
npm run db:seed      # load the demonstration workspace into the database and check it
npm run db:test      # run the database tests on an embedded Postgres (no setup needed)
```

## Domain core (`packages/core`)

| Path | What it holds |
|---|---|
| `src/types.ts` | Domain types (accounts, cards, loans, holdings, goals, commitments, transactions). Written the way a future API would return them. |
| `src/data/core.ts` | Fixture records: profile, accounts, cards, loans, holdings, assets, policies, goals, commitments. |
| `src/data/ledger.ts` | Builds the seeded ledger (May to Nov 2026), card statements derived from card spends, and dated bill occurrences. |
| `src/workspace.ts` | `createWorkspace(records, today)`: every figure the screens show (balances, card status, loans, net worth, budgets, bills, attention items), computed from one user's records. |
| `src/data/index.ts` | The demonstration workspace: the fixtures run through `createWorkspace`, with the earlier export names bound to it. Only the demo seed and the mobile app use it; the web app may not import it. |
| `src/transactions.ts` | Transaction filters, periods and totals, and the drafts and validation behind the add form. |
| `src/payments.ts`, `src/occurrences.ts` | Bill rules: when a payment counts, bill and statement status, and the bill totals. The rest of paying a bill is on the workspace. |
| `src/session-ledger.ts` | The ledger with this session's additions, edits and deletions applied. |
| `src/format.ts` | INR formatting (lakh/crore or million/billion, compact figures) and date helpers. Dates are plain ISO strings handled in UTC, so server, browser and phone render the same. |
| `src/currencies.ts` | The fixed list of currency codes the app accepts. |

Apps import modules by name, for example `@myfinancespace/core/format` or `@myfinancespace/core/data`. The core must run in Node, browsers and Hermes (the phone's JavaScript engine), so its type check rejects browser and Node globals, and its lint rejects React, Next, Expo and React Native imports, reading the clock, and `Intl` APIs Hermes lacks. See `CONSTITUTION.md`, Article 1.

## Web app (`apps/web`)

| Path | What it holds |
|---|---|
| `src/components/shell/` | App shell: rail, top bar, command palette, keyboard shortcuts, theme/density/rail preferences. |
| `src/components/inspector/` | The side inspector (one panel per entity) and the add/edit transaction form. |
| `src/components/views/` | One client view per workspace. Route files in `src/app/**/page.tsx` stay thin. |
| `src/components/calendar/MonthSheet.tsx` | The month calendar used on the overview and in Bills & calendar. |
| `src/components/charts/` | Dependency-free charts (trend line, grouped/stacked columns, segmented bar). |
| `src/app/myfinancespace.css` | Imports the design tokens; component classes, browser-surface theming. |
| `src/app/api/v1/` | HTTP API route handlers. Every one requires a signed-in user (see Sign-in). `auth` holds the sign-in endpoints. `transcriptions` turns a voice clip into text and reports its cost. Every model runs through Vercel AI Gateway (`AI_GATEWAY_API_KEY`): Grok STT by default, and Gemini Transcribe 1 stands in when the chosen model is busy (the gateway's free tier allows each one 5 requests a minute). `ai-credits` returns the gateway's credit balance. Keys go in `apps/web/.env.local` (see `apps/web/.env.example`). The supported models, their approximate prices and the request contract are in `packages/core/src/transcription.ts`. You choose the model in Settings › Voice input. |
| `src/components/chat/` | Ask AI panel, answered by the assistant. The mic button records with `useDictation.ts`, which needs HTTPS or localhost. |
| `src/components/assistant/` | The assistant on the client. `VoiceAssistant.tsx` is the voice sheet: hold or tap Space, or press the mic in the top bar, and say what you spent or ask a question. `ProposalForm.tsx` shows the transactions it heard as a form to confirm, with anything you didn't say filled in from your habits and flagged. Under `next dev` only, the sheet also shows `DevUsage.tsx`: which voice and language models ran (and any stand-in), with each one's time, tokens and AI Gateway cost. |
| `src/server/assistant.ts`, `src/app/api/v1/chat/` | The assistant itself (`POST /api/v1/chat`): an AI SDK agent that reads your records through the core's rules and proposes transactions for you to confirm. It runs MiniMax M3.1 Flash through Vercel AI Gateway (`AI_GATEWAY_API_KEY`), sent only to providers that don't train on prompts. Set `ASSISTANT_MODEL` to another AI Gateway model id, such as `anthropic/claude-haiku-5.5`, which needs paid gateway credit. Its tools and their rules are in `packages/core/src/assistant.ts`. |

**Deploying.** On Vercel, set the project's **Root Directory** to `apps/web`. Vercel installs from the repo root and builds only the web app.

## Mobile app (`apps/mobile`)

Built with [Expo](https://docs.expo.dev/) SDK 58 and Expo Router. It has five tabs: Overview, Accounts (with a passbook for each account), Transactions (search, filter, add, edit, delete), Bills (month calendar, mark as paid) and More, which is a placeholder. Figures and rules come from the shared core, so they match the web. Changes last until the app closes.

### Try it on your phone (no Android Studio needed)

1. Install **Expo Go** from the Play Store or the App Store.
2. Run `npm run mobile` and scan the QR code: with Expo Go on Android, or with the Camera app on an iPhone. The phone and the computer need to be on the same Wi-Fi network. If they can't be, run `npm run mobile -- --tunnel`.

Saving a file updates the app on the phone within a second or two.

### Build and run with Android Studio

One-time setup: install Android Studio and JDK 17, set `ANDROID_HOME`, and create an emulator, following [Expo's Android Studio guide](https://docs.expo.dev/workflow/android-studio-emulator/).

```bash
npm install
npm run android                                  # builds the app, installs it on the emulator or a USB device, starts the dev server
npm run mobile:native -- --platform android      # only generates apps/mobile/android/, to open in Android Studio
```

To work in Android Studio, choose **File › Open** and pick `apps/mobile/android`. Keep `npm run mobile` running while you run a debug build from Android Studio, because the app loads its JavaScript from that server.

**`android/` and `ios/` are generated, not committed.** They are built from `apps/mobile/app.json` and the installed packages (Expo's Continuous Native Generation). That keeps SDK upgrades simple. To change a native setting (app name, icon, permissions), edit `app.json` and regenerate with `npm run mobile:native -- --clean`. Don't edit the generated folders by hand.

### iOS

`npm run ios` needs a Mac with Xcode. Without a Mac, EAS can build and submit the iOS app in the cloud: `npx eas-cli@latest build --platform ios`.

### Before the first store upload

The app id in `apps/mobile/app.json` is `com.myfinancespace.app` (both `android.package` and `ios.bundleIdentifier`), from the product's domain, `myfinancespace.com`. The Play Store and the App Store don't allow changing it after the first upload.

## Conventions

- **One record, many views.** A loan, holding or account has one id and appears everywhere through selectors, so nothing is counted twice.
- **Colour has one job each.** Calendar red: money due, overdue or lost. Pen blue: your own actions, selection and focus. Data series use the validated `--c1`…`--c6` palette.
- **Session-only edits.** Added or edited transactions and bills marked paid live in React state (`apps/web/src/components/workspace/state.tsx`) and reset on reload. Theme, density and rail state persist in `localStorage`.
- **Cache Components is on.** Pages are prerendered. Anything that reads URL data (`useSearchParams`, dynamic `params`) sits inside a `<Suspense>` boundary with a skeleton fallback.

## Database (`packages/db`)

Postgres, through [Drizzle ORM](https://orm.drizzle.team) and the standard `pg` driver. Nothing in code names the database provider, so moving from Neon to Supabase, RDS, Cloud SQL or a local server means changing the connection URL and copying the data. The lint rejects provider SDKs, and `npm run db:test` runs everything on PGlite, an embedded stock Postgres, to prove it.

No client reads the database yet. It holds the same demonstration workspace as the fixtures, for one demo user (`demo@example.com`).

| Path | What it holds |
|---|---|
| `src/schema.ts` | Every table, with the conventions at the top: UUID ids, a `user_id` on every row, soft deletes, money as `bigint` minor units, and codes as text. |
| `migrations/` | The SQL migrations Drizzle generates from the schema. Never edit one that has been applied: add a new one. |
| `src/repositories/` | Create, read, update, delete and restore for every record, scoped to one user and returning core domain types. Balances, card outstanding and bill status are computed on read (`ledger.ts`). `workspace.ts` loads everything a user's workspace shows in one call. |
| `src/seed/` | Loads the fixtures into the database, then checks that they read back unchanged. |
| `scripts/` | `migrate`, `seed` and `test`. |

**Setup.** Copy `packages/db/.env.example` to `packages/db/.env` and set `DATABASE_URL` (the pooled URL) and `DATABASE_DIRECT_URL` (the direct URL, used for migrations). Then run `npm run db:migrate` and `npm run db:seed`. The current database is a Neon project in Singapore (`aws-ap-southeast-1`) on Postgres 17.

**Changing the schema.** Edit `src/schema.ts`, run `npm run db:generate -- --name <what_changed>`, read the SQL it writes, then run `npm run db:test` and `npm run db:migrate`. New columns must be nullable or have a default, because older app versions keep running (CONSTITUTION.md, Article 5). Rules for agents are in `packages/db/AGENTS.md`.

**Moving to another Postgres.** Create the database, set the two URLs to it, run `npm run db:migrate`, and copy the data with `pg_dump --data-only` and `psql` (or start fresh with `npm run db:seed`).

## Sign-in

You sign in by email and password at `/sign-in`, or create an account at `/sign-up`. In development, any email address and any non-empty password work, even `123`, and there is no email to confirm (CONSTITUTION.md, G14). Every page sends you to sign-in until you do. To sign out, open the initials at the top right and choose **Sign out** (also in **Settings › Account**). Signing out reloads the app, so nothing from the last session stays in memory.

Every account sees only its own records, loaded from `GET /api/v1/workspace`. A new account starts with nothing: no accounts, transactions, categories or bills. Each empty screen offers to add the first record, and **Settings › Categories** can add a common set of categories in one go. To see the full app, sign in as **demo@example.com** with the password **demo**; `npm run db:seed` recreates that account.

| Where | What it does |
|---|---|
| `packages/db/src/auth.ts` | `createAuth`: [Better Auth](https://www.better-auth.com) over the app's Postgres. Users are the `users` table; sessions and sign-in methods live in the `auth_*` tables. Adding Google later means adding a `socialProviders` entry here. |
| `apps/web/src/app/api/v1/auth/[...all]/route.ts` | The sign-in endpoints: `sign-up/email`, `sign-in/email`, `sign-out`, `get-session`. |
| `apps/web/src/server/api.ts` | `requireUser(request)` for route handlers. It accepts the web session cookie or a native app's `Authorization: Bearer <token>`, and otherwise answers 401. |
| `apps/web/src/proxy.ts` | Sends visitors without a session cookie to `/sign-in`, then back where they were going. |
| `packages/core/src/auth.ts` | The credential rules both apps and the server share, including the development password policy. |

**Setup.** In `apps/web/.env.local`, set `DATABASE_URL` (the pooled URL from `packages/db/.env`), `BETTER_AUTH_SECRET` (`openssl rand -base64 32`) and `BETTER_AUTH_URL`, the address you open the app at (`http://localhost:4000`). Sign-in from any other address is refused with `invalid_origin`. If you reach the dev server through a tunnel or another host name, add that origin to `AUTH_TRUSTED_ORIGINS`. The same list lets that host load dev assets (`allowedDevOrigins` in `next.config.ts`).

**Native apps** sign in with the same endpoints. The response's `set-auth-token` header carries a session token, which the app sends as `Authorization: Bearer <token>` and keeps in SecureStore. The mobile app doesn't sign in yet (G15).

## Where screens get their data

Web screens call `useWorkspace()` (`apps/web/src/components/workspace/data.tsx`), which loads `/api/v1/workspace` once and runs `createWorkspace` on the result. Use its fields and methods (`ws.cashAccounts`, `ws.cardStatus(id, txns)`, `ws.today`) rather than any fixture. A new screen must work on an empty workspace: check for empty lists, and show an `EmptyPage` or `EmptyState` saying what will appear there, with a button that adds the first record. The database seeds only the demo account.

## How changes are saved

Every change is a command to the API (CONSTITUTION.md, Article 3), and every command saves.

| Command | Endpoint |
|---|---|
| `<collection>.create` | `POST /api/v1/<collection>`, the record with an id the client made (a UUIDv7). A retry returns the stored record. |
| `<collection>.get` | `GET /api/v1/<collection>/<id>` |
| `<collection>.update` | `PATCH /api/v1/<collection>/<id>`, a JSON merge patch: the fields that change, `null` to clear one. |
| `<collection>.delete` | `DELETE /api/v1/<collection>/<id>`, a soft delete. Answers 409 `in_use` while other records use it. |
| `<collection>.restore` | `POST /api/v1/<collection>/<id>/restore`, the Undo after a delete. |
| `equityPlans.save` / `.delete` | `PUT` / `DELETE /api/v1/equity-plans/<id>`. Saving a deleted plan restores it. |
| `equityMarketInputs.save` | `PUT /api/v1/equity-market-inputs` |
| `preferences.update` | `PATCH /api/v1/preferences` |

`<collection>` is one of `accounts`, `cards`, `loans`, `holdings`, `assets`, `policies`, `goals`, `commitments` (bills), `categories` and `transactions`. Each record's fields, and the rules it must meet, are in `packages/core/src/records.ts`. The web forms and the server run the same `validateRecord`, and a refusal answers 422 with a message per field in `error.details.fields`.

On the web, screens change records through `useRecords()`, `useLedger()`, `useEmployeeEquity()` and `usePrefs()` (`apps/web/src/components/workspace/state.tsx`). The change shows at once, computed by the core's `applyCommand`. Commands go to the server one at a time, and once none are waiting the workspace is read again, so the server's figures are final. If the server refuses a change, a toast says why and the change disappears. To add a form for a new kind of record, add a `FormSpec` in `apps/web/src/components/records/specs.ts`.

A commitment (a recurring bill) with a first due date (`startsOn`) gets its bills scheduled by the server from last month to three months ahead, each time the workspace is read (CONSTITUTION.md, G17).
