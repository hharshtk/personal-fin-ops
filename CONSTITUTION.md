# MyFinanceSpace Constitution

**Ratified:** 23 Nov 2026 · **Applies to:** every change in this repository, by people or agents · **Changes:** only through [Amendments](#amendments)

MyFinanceSpace will ship as three clients: this web app, an iOS app and an Android app. All three show the same figures and change the same records. This document sets the rules that stop the web app from turning into something only a browser can run.

If a change conflicts with an article, the article wins. If the article is wrong, amend it first in its own change. Don't bend it quietly inside a feature.

[PRODUCT.md](PRODUCT.md) says what we build and for whom. This file says how we build it so the same product can run on iOS and Android.

---

## The target shape

```
   Web app (Next.js)        iOS app        Android app
   apps/web                 └── apps/mobile (Expo) ──┘
          │                    │                │
          └──────────┬─────────┴────────────────┘
                     ▼
          HTTP API  /api/v1        ← the one contract every client shares
                     │
          Services                 ← queries, commands, auth, validation
                     │
          Domain core              ← pure TypeScript: types, rules, calculations, formatting
          packages/core
                     │
          Storage                  ← Postgres, through packages/db (Drizzle)
```

A client may also run the domain core itself, for instant display or offline use. The server's result is still the authoritative one.

**The repository** is one npm-workspaces monorepo. `apps/web` is the Next.js web app and also serves `/api/v1`. `apps/mobile` is one Expo codebase that builds both the iOS and the Android app. `packages/core` is `@myfinancespace/core`, which both apps import. `packages/db` is `@myfinancespace/db`, the server-only storage layer: the Postgres schema, its migrations and the repositories the API will call.

**Phase 1 (now):** the API covers sign-in, the signed-in user's workspace (`GET /api/v1/workspace`), every write as a command (`/api/v1/<collection>` for accounts, cards, loans, holdings, assets, policies, goals, commitments, categories and transactions, plus equity plans, market inputs and preferences), voice input, the assistant and AI credits. The web app shows each user's own records, computed by the core: a new account starts empty, adds its own records from each screen, and only the seeded demo account holds the demonstration data. The mobile app still runs on the fixtures (G15). Every call must stay one that could become an API call without changing what it means. Some articles below only start to bind once the API exists, and they say so.

---

## Articles

### 1. The domain core is platform-free

**Rule.** Everything in `packages/core/` is plain TypeScript: data in, data out. It imports nothing from `react`, `react-native`, `next`, `expo` or any app, and it uses no browser or Node-only globals (`window`, `document`, `localStorage`, `fs`, `process.env`).

**Why.** The core is the one part we reuse unchanged on the server behind the API, in the web client and in the Expo app. Once it depends on the DOM, none of those uses are possible.

- It must run in Node, modern browsers and Hermes (React Native's JavaScript engine). Before using an `Intl` API other than `NumberFormat` or `DateTimeFormat`, confirm that Hermes supports it.
- No module-level mutable state. The same input always gives the same output.
- "Today" is a parameter. A rule never calls `new Date()` or `Date.now()`.
- It takes on runtime dependencies only if they run on all three engines. Say why in the change.
- **Enforced.** The core's `tsconfig.json` loads no DOM or Node types. Its ESLint config rejects imports of UI frameworks, platform modules and apps, reads of the clock, and the `Intl` APIs Hermes lacks. `npm run typecheck` and `npm run lint` fail on a violation.

### 2. Clients display; the core decides

**Rule.** Any logic that decides a money figure, a status, a date, an eligibility or a validation result lives in the core, not in a component.

**Test.** *If the iOS app had to show this same figure or label, would it have to re-implement this code?* If so, the code belongs in `packages/core/`.

Components keep layout, display choices, UI state (open, selected, filtered), focus and motion.

- **Follow this:** `planOccurrencePayment` in [payments.ts](packages/core/src/payments.ts) holds the settlement rule. `usePayOccurrence` in [actions.ts](apps/web/src/components/workspace/actions.ts) only commits the result and shows a toast.
- **Not this:** `statementStatus` in [CreditCards.tsx](apps/web/src/components/views/CreditCards.tsx) decides whether a card statement is paid, due or overdue inside a view.

### 3. Every read is a query, every write is a command

**Rule.** Reads go through named query functions and changes go through named commands. Both take and return JSON-serializable data only.

- **Serializable** means strings, numbers, booleans, `null`, arrays and plain objects. No `Date`, `Set`, `Map`, class instances or functions cross the boundary. A `Set` held inside React state is fine because it never crosses.
- **Names match the future API:** `transactions.create`, `occurrences.pay`, `equityPlans.save`. A command and its endpoint share one name.
- **The creating client supplies the id** of any new record (Article 6). A retried command then never creates a duplicate.
- **Validation lives with the command, in the core.** `validateEquityPlan` in [employee-equity.ts](packages/core/src/employee-equity.ts) is the pattern. Clients may run the same function early for better UX, and the server runs it again.
- **Undo is a command too**, for example deleting the transaction a payment created. A closure that only the web client can run is not enough.
- **Plan, then commit.** Work out the change with a pure function, then apply it. Mobile clients and the server can reuse the pure half.

### 4. The HTTP API is the only door to the backend

*Binds from the first backend change.*

- All client-server traffic goes through versioned JSON endpoints under `/api/v1/`, built as Route Handlers (`apps/web/src/app/api/v1/**/route.ts`). The web app calls those endpoints or the same service functions behind them.
- Server Functions (`"use server"`) and Server Components may serve the web app, but only as thin wrappers over the services the API calls. No capability may exist only as a Server Function or only inside a Server Component. Next.js identifies Server Functions with ids it generates at build time, so a mobile app cannot call them reliably.
- An OpenAPI document describes the API and is checked against the shared types. Mobile clients generate their models from it, not from hand-copied types.
- Auth works with bearer tokens: OAuth 2.1 / OpenID Connect with PKCE for the native apps. The web app may use cookie sessions in addition, but never as the only option.
- Errors use one shape everywhere: `{ "error": { "code", "message", "details"? } }`. The `code` is stable and machine-readable, and clients branch on it, never on `message`.
- Every list endpoint is paginated with cursors from its first version.

### 5. Contracts only grow

**Rule.** Once a field, endpoint, enum value or route ships, it is never renamed, repurposed or given a new type. Changes go in this order: add, deprecate, remove.

**Why.** A web deploy reaches every user within seconds. A mobile release takes days to pass store review, and some people never update. An app version from a year ago must keep working or ask the user to update.

- New fields are optional or get a server-side default.
- Enums are open. Clients handle values they don't recognise with a neutral fallback, so we can add a `TxnType` or `PaymentMethod` without breaking older apps.
- A breaking change needs a new version (`/api/v2`). The API can also declare a minimum supported app version, and every client honours it.
- Until the API schema exists, [types.ts](packages/core/src/types.ts) is the contract. Edit it with the same care.
- URL paths are part of the contract (Article 8). A renamed route ships with a redirect, the way `apps/web/next.config.ts` redirects the old `/liabilities/<card>` paths.

### 6. Data rules

| Concern | Rule |
|---|---|
| **IDs** | Opaque strings. New records get a UUIDv7 from whichever client creates them. Never parse meaning out of an id, and never build one from a counter or from another id. |
| **Calendar dates** | `YYYY-MM-DD` with no time zone (`ISODate`). Months are `YYYY-MM` (`MonthKey`). |
| **Timestamps** | ISO 8601 in UTC with a `Z`, for example `2026-11-23T04:30:00Z`. |
| **"Today"** | One function computes it in the user's time zone (a profile setting, default `Asia/Kolkata`) and passes it into rules. Phase 1 uses the fixed `AS_OF`. |
| **Money** | Always paired with a currency code. On the wire, amounts are integers in minor units (paise). Prices, unit counts and rates that need more precision, such as ESOP/ESPP figures to 8 decimal places, travel as decimal strings. Money arithmetic rounds to minor units through one core helper, never through ad-hoc `toFixed`. |
| **Signs** | Amounts are signed from the owning account's side: positive is money in, negative is money out. `Transaction.amount` already works this way. |
| **Derived figures** | Balances, card outstanding, loan outstanding and net worth are computed from records. No client ever writes them. |
| **Record metadata** | Every stored record has `id`, `createdAt` and `updatedAt`. Deletes are soft (a `deletedAt` tombstone), so a device that was offline still finds out about them. |
| **Codes, not copy** | Records store codes (`kind: "home"`) rather than display text ("Home loan"). Clients map codes to words. Text the user entered, such as names and notes, is stored as entered. |
| **Formatting** | The API returns raw values, never formatted strings. Lakh/crore grouping and date display come from [format.ts](packages/core/src/format.ts), which every client uses or ports exactly. |

### 7. Built to sync before it syncs

People will open the mobile app with no signal. Design today so that adding offline support later is an addition, not a rewrite.

- Commands are idempotent (client-supplied ids, Article 6) and carry everything needed to replay them later.
- An optimistic update runs the same core rule as the server, then takes the server's result as final.
- Ledgers grow by appending. A payment is a new transaction. Undo deletes that transaction; it never edits a balance.
- If two devices edit the same record, the later `updatedAt` wins, unless an article says otherwise for that record type.
- *From the backend onward:* anything that must happen while the app is closed is computed by the server on a schedule, not by a client timer. That covers bill reminders, due and overdue changes, statement generation and push notifications. Clients only display the results. Preferences such as `billReminderDays` are inputs to those jobs.

### 8. Every screen and record has an address

**Rule.** Every screen, and every record a user can open, has a stable URL path. Mobile deep links and push notifications use the same paths, served as universal links on iOS and app links on Android.

- Paths are part of the contract (Article 5).
- A record opened in the inspector needs an address too, for example `?inspect=loan:<id>`, so that a notification can open it directly.
- URL state contains ids and codes, never display text.

### 9. Touch is a first-class input

**Rule.** Every capability can be reached by tapping, on a screen 360 points wide. Keyboard shortcuts, the command palette, hover and right-click make things faster, but none of them is ever the only way to do something.

- Touch targets are at least 44×44 pt (iOS) or 48×48 dp (Android) in touch layouts.
- Nothing is shown on hover only. Chart tooltips and similar details also open on tap or press.
- Web patterns have native counterparts: the inspector becomes a pushed screen or bottom sheet, the command palette becomes search, and a toast with Undo becomes a snackbar. A new pattern needs an obvious mobile form. If it doesn't have one, describe the mobile form in the change.
- Inputs declare their type (`inputMode="decimal"`, date inputs) so the phone shows the right keyboard.

### 10. Design tokens, not values

- Colour, type, spacing, radius and motion come from named tokens, currently the custom properties in [myfinancespace.css](apps/web/src/app/myfinancespace.css). Components don't hard-code hex values or one-off sizes.
- A token means the same thing on every platform. Calendar red is money due, overdue or lost. Pen blue is your own actions, selection and focus. Data series use `--c1` to `--c6`.
- Token names describe purpose (`--ink-2`, `--pen-wash`), not appearance (`--grey-600`). When mobile work starts, the tokens move to one platform-neutral source (JSON) that generates CSS, Swift and Compose values. Semantic names keep that move mechanical.

### 11. Platform capabilities sit behind interfaces

- `apps/web/` is web UI and `apps/mobile/` is phone UI. Each may use its own platform's APIs directly for behaviour only that platform has, such as focus, viewport and print on the web.
- Code meant to be shared, meaning the core and anything that may later be shared, receives platform capabilities through an injected interface. Those capabilities are storage, secure storage, clipboard, share/export, notifications, haptics, biometrics and time.
- Each preference belongs to either the account or the device:
  - **Account** (stored on the profile, synced): number system, financial-year start, week start, bill reminder days, budget alert threshold, default transaction period, show paise, the agent and decision models for statement imports.
  - **Device** (stays local): theme, density, rail state.
- Financial data and auth tokens are never stored as plain text in `localStorage` or `AsyncStorage`. On mobile they go in the Keychain (iOS) or Keystore (Android).

### 12. The assistant uses the same doors

- Chat runs through a server endpoint that streams the AI SDK UI message format, which mobile clients can consume too. The swap point is `ChatTransport`; today it is `assistantTransport` in [messages.ts](apps/web/src/components/assistant/messages.ts), which talks to `POST /api/v1/chat`.
- No client ever holds a model API key.
- The assistant's tools are the queries and commands from Article 3, with the same validation and the same auth. The assistant gets no back door.
- Every change the assistant makes goes through a command the user can see and undo.

---

## Checklist for every change

Copy into the PR description, or have your agent go through it before finishing.

- [ ] `npm run typecheck` and `npm run lint` pass from the repo root, so nothing in `packages/core/` imports React, Next, React Native or Expo, uses a browser/Node global, reads the clock or calls an `Intl` API Hermes lacks (Art. 1)
- [ ] New money, status, date or validation logic is in `packages/core/`, not in an app (Art. 2)
- [ ] New writes are named commands with serializable input and a client-generated id (Art. 3, 6)
- [ ] No field, enum value or route renamed or repurposed, and new fields are optional (Art. 5)
- [ ] Any new screen or openable record has a URL (Art. 8)
- [ ] Works by touch at 360 pt wide, with nothing shown on hover only, and every shortcut has a visible equivalent (Art. 9)
- [ ] No hard-coded colours or one-off sizes (Art. 10)
- [ ] Any new preference is marked as account-level or device-level (Art. 11)
- [ ] Schema changes are a new migration from `npm run db:generate`, never an edit to an applied one, and `npm run db:test` passes (Art. 5, Decision 4)
- [ ] Every new `/api/v1` endpoint checks the caller with `requireUser` and only touches that user's records (Art. 4)

---

## Where the code stands (12 Dec 2026)

**Already in line**

- `packages/core/` has no React, Next or DOM imports, and its type check and lint enforce that.
- The Expo app in `apps/mobile/` imports the core unchanged, and its Android bundle compiles to Hermes bytecode (`npx expo export --platform android`).
- The core uses a fixed currency list ([currencies.ts](packages/core/src/currencies.ts)) instead of `Intl.supportedValuesOf`, which Hermes lacks. This closed G7.
- `packages/core/src/types.ts` describes records the way an API would return them. Dates are ISO strings handled in UTC.
- Transaction filters, totals and validation ([transactions.ts](packages/core/src/transactions.ts)), and the session ledger ([session-ledger.ts](packages/core/src/session-ledger.ts)) live in the core and both apps use them. New transactions get a UUIDv7 ([ids.ts](packages/core/src/ids.ts)), and deleting a payment makes its bill unpaid again. This closed G1.
- Payment settlement is pure and React-free, and it follows the plan-then-commit split (`packages/core/src/payments.ts`).
- Employee-equity validation lives in the core.
- Chat runs through a swappable `ChatTransport` to `POST /api/v1/chat`. The assistant reads the caller's records through the core's rules and changes nothing itself: it proposes transactions, the client shows them as a form, and the user's confirmation sends the ordinary `transactions.create` command, which they can undo. Its tool contracts and the rules that fill in a proposal live in [assistant.ts](packages/core/src/assistant.ts).
- Components contain no hard-coded hex colours, and tokens already have semantic names.
- Colour, type and radius tokens live in [tokens.json](packages/tokens/tokens.json), which generates the web CSS and the app's values. `npm run typecheck` fails if the generated files are out of date. This closed G12.
- Theme, density and rail state are stored per device.
- The storage layer ([packages/db](packages/db/)) follows Article 6 from its first migration. Records have UUID ids, `created_at`, `updated_at` and soft-delete `deleted_at`. Money is stored in minor units, converted only by [money.ts](packages/core/src/money.ts). References between records can't cross users. Balances and bill statuses are computed, never stored. The demonstration workspace seeds into it and reads back identical to the fixtures, and its tests run on stock Postgres as well as Neon.
- Bill status, card statement status and "what counts as a payment" are core rules ([occurrences.ts](packages/core/src/occurrences.ts)) shared by the fixtures and the database. This closed G3.
- Every calculation takes its records as arguments: `createWorkspace(records, today)` ([workspace.ts](packages/core/src/workspace.ts)) runs on a user's own records or on the fixtures alike. The web app loads the signed-in user's records from `/api/v1/workspace` and reads them through `useWorkspace()`, and its lint rejects importing the fixtures. "Today" comes from the user's time zone. This closed G4 and G5.
- New employee-equity plans, tranches, purchase dates and activity get UUIDv7 ids instead of a counter.
- Every write is a command through the API (Article 3). [records.ts](packages/core/src/records.ts) holds each record's stored shape, its validation and what blocks a delete; [commands.ts](packages/core/src/commands.ts) maps each command to its request and to the change it makes, which the web app applies at once and then replaces with the server's records. The server validates again with the same functions ([records.ts](apps/web/src/server/records.ts)). Commands go out one at a time, so an Undo never overtakes what it undoes. Preferences save to the account. This closed G10 and G16. `workspace.reset` (`POST /api/v1/workspace/reset`, Settings › Data) gives an account a clean slate: it soft-deletes every record the user owns in one transaction and keeps the user, their sign-in, profile and preferences. It has no undo, so the request carries the word the user typed, checked by the core's `confirmsReset` on both sides.
- Sign-in works by email and password ([auth.ts](packages/db/src/auth.ts), Decision 5). The web app holds an HttpOnly session cookie. Native apps get the same session as a bearer token. Both existing endpoints refuse requests without a session, and the credential rules live in the core ([auth.ts](packages/core/src/auth.ts)).
- Statement import follows Articles 3, 4 and 12. Uploading a statement (`POST /api/v1/imports`) reads its tables on the server: spreadsheets and text formats are parsed, and PDFs and photos are transcribed by the user's chosen agent model. The import agent (`POST /api/v1/imports/<id>/chat`, the AI SDK UI message stream) only edits the import's plan; it starts as soon as the upload opens, asks the user what it can't tell as a form, offers an account the statement names that the user doesn't have as the app's own form for adding one (`createAccount`: the client adds it with the ordinary create command, then answers the tool, and the server points the source at it), and proposes the plan as a review. How a plan turns rows into records, including duplicates, transfers and new accounts and categories, is the core's `planImport` ([imports.ts](packages/core/src/imports.ts)), which the server and the review both run. Nothing is saved until the user confirms, which sends the `imports.commit` command; `imports.delete` undoes the whole import. Every import model is called through the Vercel AI Gateway with the server's one key, `AI_GATEWAY_API_KEY`, which also runs the assistant and every transcription model. The user picks two, each an account preference: the agent model (`importModel`), which reads the statement and builds the plan, and the decision model (`importDecisionModel`), which files payees with odds through the AI SDK's `experimental_decide`. Both lists are in [import-models.ts](packages/core/src/import-models.ts). Each agent step streams the model's thought summaries as reasoning parts, so a client can show what the importer is working out while it waits. The agent's `categorisePayees` sends each payee to the decision model on its own, hands the rest to the agent model when the decision model stops (a rate limit, no credit), and streams every answer to the client as the tool's preliminary outputs, so any client that reads the UI message stream can show payees being filed live; the question it asks and how an answer files a payee are the core's ([import-decisions.ts](packages/core/src/import-decisions.ts)). The route also streams the plan each time the agent stores it, as a transient `data-plan` part. From that plan, the decision model's streamed progress and the forms the importer waits on, the core's `importBoard` ([import-progress.ts](packages/core/src/import-progress.ts)) says where every row stands (waiting, asked about, in the decision model, or settled in a category or a lane) and why (`ImportRow.cause`); the web page shows it as a live board, and a phone app can show the same. The review's figures (`importReviewSummary`) and the user's row corrections (`withRowOverride`, `rowToggle`) are core rules too.
- The overview's figures and findings are core rules that both apps run: cash flows that leave out transfers and investment purchases ([flows.ts](packages/core/src/flows.ts)), how current the records are ([freshness.ts](packages/core/src/freshness.ts)), the cash projection and safe-to-spend ([outlook.ts](packages/core/src/outlook.ts)), spending pace and variance ([spending.ts](packages/core/src/spending.ts)), what moved net worth ([wealth.ts](packages/core/src/wealth.ts)), the attention detectors ([insights.ts](packages/core/src/insights.ts)) and the briefing, figures and layout that combine them ([overview.ts](packages/core/src/overview.ts)). The web overview and the mobile overview both call `buildOverview`.

**Gaps to close.** Fix each one the next time you touch that code. All must be closed before the first API endpoint ships.

| # | Gap | Article | Where |
|---|---|---|---|
| G2 | The fixtures still build bill ids as `<commitmentId>@<date>`, and card statements find their bill by that pattern when the fixtures have no bill for them. Stored bills have UUIDs, and nothing parses an id any more. | 6 | [ledger.ts](packages/core/src/data/ledger.ts), [workspace.ts](packages/core/src/workspace.ts) |
| G6 | Money is a JavaScript float in rupees inside the core, and equity rounding uses `toFixed`. Storage already holds minor units, and [money.ts](packages/core/src/money.ts) is the one conversion. | 6 | [types.ts](packages/core/src/types.ts), [employee-equity.ts](packages/core/src/employee-equity.ts) |
| G8 | Policies, goals, assets, commitments and transactions have no URL of their own. `entityHref` falls back to the list page. The mobile app gives transactions and bills the addresses `/transactions/<id>` and `/calendar/<occurrence id>`, plus `/transactions/new`, `/transactions/<id>/edit` and a `/more` tab. The web app has none of those yet, so a link shared from the phone does not open on the web. | 8 | [index.ts:553](packages/core/src/data/index.ts#L553) |
| G9 | Stored records have `created_at`, `updated_at` and `deleted_at`, and deletes through the API are soft, but the domain types don't carry the timestamps yet, so a client can't ask what changed since it last synced. The mobile app's session deletes are still hard deletes. | 6, 7 | [types.ts](packages/core/src/types.ts), [mobile ledger.tsx](apps/mobile/src/state/ledger.tsx) |
| G11 | No endpoint has an OpenAPI description yet: the record commands (`/api/v1/<collection>`, `/api/v1/equity-plans/<id>`, `/api/v1/equity-market-inputs`, `/api/v1/preferences`), `POST /api/v1/transcriptions` (voice input), `POST /api/v1/chat` (the assistant), `GET /api/v1/ai-credits`, `POST /api/v1/workspace/reset`, and statement import (`GET` and `POST /api/v1/imports`, `GET` and `DELETE /api/v1/imports/<id>`, and `POST /api/v1/imports/<id>/chat`, `/commit` and `/restore`). Their contracts are the core's types and validators for now. Every endpoint requires a signed-in user, but sign-up is open, so anyone who can reach a deployment can make an account and spend AI Gateway credits through the voice, assistant and import endpoints. Keep deployments behind Vercel Deployment Protection until sign-up is restricted. Add every endpoint, and the auth endpoints, to the OpenAPI document when it is created. | 4 | [transcriptions](apps/web/src/app/api/v1/transcriptions/route.ts), [chat](apps/web/src/app/api/v1/chat/route.ts), [ai-credits](apps/web/src/app/api/v1/ai-credits/route.ts), [imports](apps/web/src/app/api/v1/imports/) |
| G13 | Some figures are entered, not computed: goal status, and holdings' XIRR and day change. The database stores them as given. The portfolio XIRR is reported only in the fixtures (13.4), and month flows before May 2026 (`PAST_FLOWS`) exist only there too. | 2, 6 | [workspace.ts](packages/core/src/workspace.ts), [schema.ts](packages/db/src/schema.ts) |
| G14 | Development sign-in policy: any non-empty password is accepted, emails are not verified, and anyone can sign up. Before launch, raise `MIN_PASSWORD_LENGTH`, turn on email verification, and decide who may sign up. | 4, 11 | [core auth.ts](packages/core/src/auth.ts), [db auth.ts](packages/db/src/auth.ts) |
| G15 | Native sign-in is not OAuth 2.1 with PKCE yet: a native app posts the email and password and receives a bearer session token. The mobile app has no sign-in screen and makes no API calls. When it starts calling `/api/v1`, it signs in through Better Auth's Expo client and keeps the token in SecureStore (Article 11). Third-party sign-in such as Google uses PKCE through that client. | 4, 11 | [db auth.ts](packages/db/src/auth.ts), `apps/mobile/` |
| G17 | Bills are scheduled when the workspace is read (`occurrences.schedule` in `GET /api/v1/workspace`), not by a server job, so a bill only exists once some client has opened the workspace. Reminders and push notifications will need the scheduled job. | 7 | [workspace route](apps/web/src/app/api/v1/workspace/route.ts), [schedule.ts](packages/db/src/repositories/schedule.ts) |
| G18 | Whether you dismissed, snoozed or marked a finding as seen is stored per device, in `localStorage` under the profile id (finding ids and dates only, no amounts), so another device shows it again. It should become an account record with its own `/api/v1` command, like preferences. | 3, 7, 11 | [insight-state.ts](apps/web/src/components/overview/insight-state.ts) |
| G19 | Explanation panels have the address `/?explain=<topic>[:<key>]` on the overview. Opened from the top bar on another page they change no URL, like the other inspector panels. | 8 | [Overview.tsx](apps/web/src/components/views/Overview.tsx), [Topbar.tsx](apps/web/src/components/shell/Topbar.tsx) |
| G20 | The import page works out the agent's steps (statement, accounts, categories, your input, review) and the Decision Engine's state (standby, running, done, stopped) from the AI SDK message stream in the web app's process store, not in the core. Where every row stands is the core's (`importBoard`); these two read the stream's tool parts. Move them into the core, over structural types for the parts, when the mobile app gets an import screen. | 2 | [process.ts](apps/web/src/components/import/cockpit/process.ts) |

---

## Decisions

The articles above hold whichever way these go. Record each decision as an amendment when it is made.

1. **Mobile stack: decided 23 Nov 2026, React Native with Expo.** One codebase in `apps/mobile/` builds the iOS and Android apps and runs `packages/core/` unchanged, which is why Article 1 exists. Its `android/` and `ios/` folders are generated from `apps/mobile/app.json` (`npm run mobile:native`) and are not committed.
2. **Open: how money is represented inside the core.** The wire format is fixed by Article 6. Inside the core, values could stay floats in rupees with strict rounding, or become integers in paise. Decide before G6 is closed.
3. **Open: where the backend lives.** It could be Route Handlers in this repository or a separate service. For now `apps/web` serves `/api/v1`. A separate service would become `apps/api` and import `packages/core` and `packages/db`. Article 4 applies either way.
4. **Storage: decided 26 Nov 2026, Postgres through Drizzle ORM, with no provider lock-in.** `packages/db` holds the schema, the SQL migrations and the repositories. It talks to Postgres only through `drizzle-orm/node-postgres` and the standard `pg` driver, over a plain `DATABASE_URL`, and uses standard Postgres 14+ SQL with no extensions. Its lint rejects provider SDKs, and its tests run on an embedded stock Postgres (PGlite). Moving providers means changing the URL and copying the data. The first host is Neon in `aws-ap-southeast-1` (Singapore), the closest region Neon offers to India, on Postgres 17.
5. **Auth: decided 26 Nov 2026, Better Auth over the same Postgres.** `createAuth` in `packages/db/src/auth.ts` configures it. Better Auth's user is the `users` table, and its sessions, sign-in accounts and verification codes live in `auth_*` tables. Email and password work today. Google and other providers are added later as `socialProviders`, each one another `auth_accounts` row for the same user. The endpoints live under `/api/v1/auth` and follow Better Auth's contract, which its web and Expo clients use. Errors also carry the Article 4 shape. The web app uses the session cookie and native apps the bearer token. Route handlers check either with `requireUser` (`apps/web/src/server/api.ts`).

---

## Amendments

- An amendment is its own change, titled `constitution: <what changes>`. It says what changes and why.
- If an article blocks a change you must ship, say so in the change description, name the article, and add a row to the gaps table with a plan to close it.
- Keep this document short. An article that nobody can check in review gets cut.

**Log**

- **27 Nov 2026 · constitution: writes through the API.** Every change is a command to `/api/v1`, validated by the core on the client and again on the server, and saved. A new account adds its own records from each screen. G10 and G16 are closed, G9 narrows, G11 lists the new endpoints, and G17 records that bills are scheduled on read until a scheduled job exists.
- **26 Nov 2026 · constitution: per-user workspace.** The web app reads each user's own records, so a new account starts empty. G3, G4 and G5 are closed; G2, G10 and G13 narrow; G16 records that writes are still session-only.
- **26 Nov 2026 · constitution: decide auth.** Decision 5 is made: Better Auth over the app's Postgres, email and password for now, with providers such as Google to follow. G11 narrows to the missing OpenAPI description and open sign-up. G14 records the development sign-in policy, and G15 the native sign-in flow that Article 4 still asks for. The checklist gains an item for checking the caller.
- **26 Nov 2026 · constitution: decide storage.** Decision 4 is made: Postgres through Drizzle, provider-neutral, first hosted on Neon. `packages/db` joins the layout, and the checklist gains a migration item. G2, G6, G9 and G10 are narrowed where the storage layer already meets the article, and G13 records figures that are entered rather than computed.
- **23 Nov 2026 · constitution: decide Expo and adopt the monorepo layout.** Decision 1 is made (Expo). The repository became an npm-workspaces monorepo (`apps/web`, `apps/mobile`, `packages/core`), and the paths in this document follow it. Article 1's "can later move to `packages/core`" test became the enforced package boundary. G7 closed and G12 added.
