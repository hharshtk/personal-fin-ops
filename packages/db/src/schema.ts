/**
 * The MyFinanceSpace database, in plain Postgres (CONSTITUTION.md, Articles 5–7).
 *
 * Conventions every table follows:
 * - `id` is a UUIDv7 that the creating client supplies, so a retried create
 *   never makes a duplicate. Every record also has `created_at`, `updated_at`
 *   and `deleted_at`. Deletes are soft, so an offline device still finds out.
 * - Every record carries `user_id`. A reference to another record is a
 *   composite foreign key on (user_id, id), so a record can only point at
 *   records of the same user, whatever the API layer gets wrong.
 * - Money is a bigint in minor units (paise) in a column ending `_minor`, next
 *   to a currency column. Unit counts, prices and employee-equity figures are
 *   numeric(20, 8) and travel as decimal strings.
 * - Codes are text, not Postgres enums, so a new code needs no migration and
 *   older apps keep working (Article 5). The core validates them.
 * - Derived figures are never stored: balances, card outstanding, loan
 *   outstanding, net worth and bill status are computed from these records.
 *   The one exception is `net_worth_snapshots`, month-end history the server
 *   records because past market values cannot be recomputed.
 * - Standard Postgres only: no extensions, nothing provider-specific.
 */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  type PgTableExtraConfigValue,
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { NumberSystem } from "@myfinancespace/core/format";
import type { ImportFile, ImportFormat, ImportPlan, ImportStatus } from "@myfinancespace/core/imports";
import { DEFAULT_ACCOUNT_PREFERENCES, type AccountPreferences } from "@myfinancespace/core/preferences";
import type {
  AssetClass,
  CashAccountKind,
  CategoryGroup,
  Commitment,
  CommitmentKind,
  CreditCard,
  EquityActivity,
  EquityMarket,
  EquityMarketInput,
  EquityPlanKind,
  Goal,
  ISODate,
  Loan,
  LoanKind,
  MonthKey,
  PaymentMethod,
  PhysicalAsset,
  Policy,
  Sip,
  Transaction,
  TxnType,
} from "@myfinancespace/core/types";

/* ───────────── Column helpers ───────────── */

const id = () => uuid("id").primaryKey();
const owner = () =>
  uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });
const ref = (name: string) => uuid(name);
const money = (name: string) => bigint(name, { mode: "number" });
const decimal = (name: string) => numeric(name, { precision: 20, scale: 8 });
const percent = (name: string) => numeric(name, { precision: 9, scale: 4 });
const calendarDate = (name: string) => date(name, { mode: "string" });
const currency = (name = "currency") => varchar(name, { length: 3 });
const position = () => integer("position").notNull().default(0);
const instant = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const created = () => instant("created_at").notNull().defaultNow();
const updated = () =>
  instant("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => sql`now()`);
const timestamps = () => ({ createdAt: created(), updatedAt: updated(), deletedAt: instant("deleted_at") });

/* ───────────── Constraint helpers ───────────── */

type Owned = { id: AnyPgColumn; userId: AnyPgColumn; updatedAt: AnyPgColumn };
type Parent = { id: AnyPgColumn; userId: AnyPgColumn };

/** Rows that are not soft-deleted. */
export const live = (t: { deletedAt: AnyPgColumn }) => sql`${t.deletedAt} is null`;

/** The target of same-user references, and the index sync reads ("what changed since"). */
function ownedTable(name: string, t: Owned) {
  return [unique(`${name}_user_id_id_key`).on(t.userId, t.id), index(`${name}_user_id_updated_at_idx`).on(t.userId, t.updatedAt)];
}

/** A reference to another record of the same user. */
function sameUser(name: string, t: { userId: AnyPgColumn }, column: AnyPgColumn, parent: Parent) {
  return foreignKey({ name: `${name}_fk`, columns: [t.userId, column], foreignColumns: [parent.userId, parent.id] });
}

const currencyCheck = (name: string, column: AnyPgColumn) => check(`${name}_currency_check`, sql`${column} ~ '^[A-Z]{3}$'`);
const dayOfMonth = (name: string, column: AnyPgColumn) => check(`${name}_check`, sql`${column} between 1 and 31`);
const nonNegative = (name: string, ...columns: AnyPgColumn[]) =>
  check(`${name}_non_negative_check`, sql.join(columns.map((c) => sql`${c} >= 0`), sql` and `));

/**
 * What a transaction or commitment belongs to (`EntityRef`): at most one of
 * these is set. One column per kind keeps every link a real foreign key.
 */
const linkColumns = () => ({
  linkAccountId: ref("link_account_id"),
  linkCardId: ref("link_card_id"),
  linkLoanId: ref("link_loan_id"),
  linkHoldingId: ref("link_holding_id"),
  linkAssetId: ref("link_asset_id"),
  linkPolicyId: ref("link_policy_id"),
  linkGoalId: ref("link_goal_id"),
});
type Linked = { userId: AnyPgColumn } & Record<keyof ReturnType<typeof linkColumns>, AnyPgColumn>;

function linkConstraints(name: string, t: Linked) {
  return [
    sameUser(`${name}_link_account`, t, t.linkAccountId, ledgerAccounts),
    sameUser(`${name}_link_card`, t, t.linkCardId, ledgerAccounts),
    sameUser(`${name}_link_loan`, t, t.linkLoanId, loans),
    sameUser(`${name}_link_holding`, t, t.linkHoldingId, holdings),
    sameUser(`${name}_link_asset`, t, t.linkAssetId, physicalAssets),
    sameUser(`${name}_link_policy`, t, t.linkPolicyId, insurancePolicies),
    sameUser(`${name}_link_goal`, t, t.linkGoalId, goals),
    check(
      `${name}_one_link_check`,
      sql`num_nonnulls(${t.linkAccountId}, ${t.linkCardId}, ${t.linkLoanId}, ${t.linkHoldingId}, ${t.linkAssetId}, ${t.linkPolicyId}, ${t.linkGoalId}) <= 1`,
    ),
  ];
}

/* ───────────── People ───────────── */

export const users = pgTable(
  "users",
  {
    id: id(),
    displayName: text("display_name").notNull(),
    email: text("email"),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    city: text("city"),
    employer: text("employer"),
    jobTitle: text("job_title"),
    baseCurrency: currency("base_currency").notNull().default("INR"),
    /** Where "today" is computed for this user (Article 6). */
    timeZone: text("time_zone").notNull().default("Asia/Kolkata"),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    uniqueIndex("users_email_key").on(t.email).where(sql`${t.email} is not null and ${t.deletedAt} is null`),
    currencyCheck("users_base", t.baseCurrency),
  ],
);

const PREFS = DEFAULT_ACCOUNT_PREFERENCES;

/** Account-level preferences (Article 11). Device preferences never reach the server. */
export const userPreferences = pgTable(
  "user_preferences",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    numberSystem: text("number_system").$type<NumberSystem>().notNull().default(PREFS.numberSystem),
    compactFigures: boolean("compact_figures").notNull().default(PREFS.compactFigures),
    fyStartMonth: smallint("fy_start_month").$type<AccountPreferences["fyStartMonth"]>().notNull().default(PREFS.fyStartMonth),
    weekStart: smallint("week_start").$type<AccountPreferences["weekStart"]>().notNull().default(PREFS.weekStart),
    billReminderDays: smallint("bill_reminder_days").notNull().default(PREFS.billReminderDays),
    budgetAlertAt: smallint("budget_alert_at").notNull().default(PREFS.budgetAlertAt),
    defaultTxnPeriod: text("default_txn_period").$type<AccountPreferences["defaultTxnPeriod"]>().notNull().default(PREFS.defaultTxnPeriod),
    showPaise: boolean("show_paise").notNull().default(PREFS.showPaise),
    transcriptionModel: text("transcription_model").notNull().default(PREFS.transcriptionModel),
    importModel: text("import_model").notNull().default(PREFS.importModel),
    importDecisionModel: text("import_decision_model").notNull().default(PREFS.importDecisionModel),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t): PgTableExtraConfigValue[] => [
    check("user_preferences_fy_start_month_check", sql`${t.fyStartMonth} between 1 and 12`),
    check("user_preferences_week_start_check", sql`${t.weekStart} between 0 and 6`),
    check("user_preferences_bill_reminder_days_check", sql`${t.billReminderDays} >= 0`),
    check("user_preferences_budget_alert_at_check", sql`${t.budgetAlertAt} > 0`),
  ],
);

/* ───────────── Sign-in (Better Auth) ───────────── */

/*
 * The tables Better Auth keeps, under its field names (see src/auth.ts). They
 * hold sign-in state, not financial records, so they don't follow the record
 * conventions: no soft deletes, nothing syncs to devices, and Better Auth
 * creates and deletes rows itself. Ids are still UUIDv7s, and erasing a user
 * removes all of them.
 */

/** A signed-in device. `token` is what the web cookie and a native app's bearer header carry. */
export const authSessions = pgTable(
  "auth_sessions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique("auth_sessions_token_key"),
    expiresAt: instant("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t): PgTableExtraConfigValue[] => [index("auth_sessions_user_id_idx").on(t.userId)],
);

/**
 * A way to sign in to a user. The email-and-password account has provider
 * `credential` and keeps the password hash. A Google sign-in, later, is another
 * row for the same user with provider `google`.
 */
export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    /** The user's id at the provider. For `credential`, the user's own id. */
    accountId: text("account_id").notNull(),
    password: text("password"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: instant("access_token_expires_at"),
    refreshTokenExpiresAt: instant("refresh_token_expires_at"),
    scope: text("scope"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t): PgTableExtraConfigValue[] => [
    index("auth_accounts_user_id_idx").on(t.userId),
    uniqueIndex("auth_accounts_provider_account_key").on(t.providerId, t.accountId),
  ],
);

/** Short-lived codes: email verification and password reset, once those are turned on. */
export const authVerifications = pgTable(
  "auth_verifications",
  {
    id: id(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: instant("expires_at").notNull(),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t): PgTableExtraConfigValue[] => [index("auth_verifications_identifier_idx").on(t.identifier)],
);

/* ───────────── Categories ───────────── */

export const categories = pgTable(
  "categories",
  {
    id: id(),
    userId: owner(),
    name: text("name").notNull(),
    group: text("category_group").$type<CategoryGroup>().notNull(),
    /** Monthly budget, for spending categories. */
    monthlyBudgetMinor: money("monthly_budget_minor"),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("categories", t),
    uniqueIndex("categories_user_id_name_key").on(t.userId, t.name).where(live(t)),
    nonNegative("categories_monthly_budget", t.monthlyBudgetMinor),
  ],
);

/* ───────────── Ledger accounts: bank, cash, deposits and credit cards ───────────── */

export type LedgerAccountKind = CashAccountKind | "credit_card";

/**
 * Everything that carries transactions. One table, so every "account or card"
 * reference is one foreign key. The balance is `opening_balance_minor` (at the
 * start of `opening_balance_on`) plus every live transaction from that date on.
 * A card's balance is negative while money is owed on it.
 */
export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: id(),
    userId: owner(),
    kind: text("kind").$type<LedgerAccountKind>().notNull(),
    name: text("name").notNull(),
    institution: text("institution").notNull(),
    mask: text("mask"),
    currency: currency().notNull(),
    openingBalanceMinor: money("opening_balance_minor").notNull().default(0),
    openingBalanceOn: calendarDate("opening_balance_on").notNull(),
    // Bank, cash and deposit accounts
    openedOn: calendarDate("opened_on"),
    role: text("role"),
    liquid: boolean("liquid"),
    goalId: ref("goal_id"),
    interestRate: percent("interest_rate"),
    principalMinor: money("principal_minor"),
    maturityOn: calendarDate("maturity_on"),
    maturityAmountMinor: money("maturity_amount_minor"),
    installmentMinor: money("installment_minor"),
    installmentsPaid: smallint("installments_paid"),
    installmentsTotal: smallint("installments_total"),
    // Credit cards
    network: text("network").$type<CreditCard["network"]>(),
    creditLimitMinor: money("credit_limit_minor"),
    statementDay: smallint("statement_day"),
    dueDay: smallint("due_day"),
    rewardPoints: integer("reward_points"),
    autopayFromAccountId: ref("autopay_from_account_id"),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("ledger_accounts", t),
    sameUser("ledger_accounts_goal", t, t.goalId, goals),
    sameUser("ledger_accounts_autopay_from", t, t.autopayFromAccountId, t),
    currencyCheck("ledger_accounts", t.currency),
    dayOfMonth("ledger_accounts_statement_day", t.statementDay),
    dayOfMonth("ledger_accounts_due_day", t.dueDay),
    nonNegative("ledger_accounts", t.principalMinor, t.maturityAmountMinor, t.installmentMinor, t.creditLimitMinor, t.rewardPoints),
    check(
      "ledger_accounts_cash_fields_check",
      sql`${t.kind} = 'credit_card' or (${t.openedOn} is not null and ${t.role} is not null and ${t.liquid} is not null)`,
    ),
    check(
      "ledger_accounts_card_fields_check",
      sql`${t.kind} <> 'credit_card' or (${t.network} is not null and ${t.mask} is not null and ${t.creditLimitMinor} is not null and ${t.statementDay} is not null and ${t.dueDay} is not null and ${t.rewardPoints} is not null)`,
    ),
  ],
);

/* ───────────── Loans ───────────── */

/** The repayment schedule and the outstanding amount are computed from these terms. */
export const loans = pgTable(
  "loans",
  {
    id: id(),
    userId: owner(),
    kind: text("kind").$type<LoanKind>().notNull(),
    name: text("name").notNull(),
    lender: text("lender").notNull(),
    mask: text("mask"),
    currency: currency().notNull(),
    principalMinor: money("principal_minor").notNull(),
    rate: percent("rate").notNull(),
    rateType: text("rate_type").$type<Loan["rateType"]>().notNull(),
    tenureMonths: smallint("tenure_months").notNull(),
    emiMinor: money("emi_minor").notNull(),
    emiDay: smallint("emi_day").notNull(),
    firstEmiOn: calendarDate("first_emi_on").notNull(),
    debitAccountId: ref("debit_account_id").notNull(),
    /** What the loan paid for. */
    assetId: ref("asset_id"),
    note: text("note"),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("loans", t),
    sameUser("loans_debit_account", t, t.debitAccountId, ledgerAccounts),
    sameUser("loans_asset", t, t.assetId, physicalAssets),
    currencyCheck("loans", t.currency),
    dayOfMonth("loans_emi_day", t.emiDay),
    nonNegative("loans", t.principalMinor, t.emiMinor, t.rate),
    check("loans_tenure_months_check", sql`${t.tenureMonths} > 0`),
  ],
);

/* ───────────── Investments ───────────── */

/**
 * A holding and its latest valuation as of `valued_on`. Units, cost and price
 * are decimals. `xirr` and `day_change_pct` are reported figures until the
 * core can compute them from cash flows and prices.
 */
export const holdings = pgTable(
  "holdings",
  {
    id: id(),
    userId: owner(),
    assetClass: text("asset_class").$type<AssetClass>().notNull(),
    type: text("holding_type").notNull(),
    name: text("name").notNull(),
    symbol: text("symbol"),
    platform: text("platform").notNull(),
    currency: currency().notNull(),
    units: decimal("units"),
    avgCost: decimal("avg_cost"),
    price: decimal("price"),
    investedMinor: money("invested_minor").notNull(),
    currentValueMinor: money("current_value_minor").notNull(),
    valuedOn: calendarDate("valued_on").notNull(),
    dayChangePct: percent("day_change_pct"),
    xirr: percent("xirr"),
    goalId: ref("goal_id"),
    lockIn: text("lock_in"),
    note: text("note"),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("holdings", t),
    sameUser("holdings_goal", t, t.goalId, goals),
    currencyCheck("holdings", t.currency),
    nonNegative("holdings", t.units, t.avgCost, t.price, t.investedMinor, t.currentValueMinor),
  ],
);

export const sips = pgTable(
  "sips",
  {
    id: id(),
    userId: owner(),
    holdingId: ref("holding_id").notNull(),
    kind: text("kind").$type<Sip["kind"]>().notNull(),
    currency: currency().notNull(),
    amountMinor: money("amount_minor").notNull(),
    day: smallint("day").notNull(),
    debitAccountId: ref("debit_account_id").notNull(),
    startedOn: calendarDate("started_on").notNull(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("sips", t),
    sameUser("sips_holding", t, t.holdingId, holdings),
    sameUser("sips_debit_account", t, t.debitAccountId, ledgerAccounts),
    currencyCheck("sips", t.currency),
    dayOfMonth("sips_day", t.day),
    check("sips_amount_check", sql`${t.amountMinor} > 0`),
  ],
);

/* ───────────── Physical assets ───────────── */

export const physicalAssets = pgTable(
  "physical_assets",
  {
    id: id(),
    userId: owner(),
    kind: text("kind").$type<PhysicalAsset["kind"]>().notNull(),
    name: text("name").notNull(),
    detail: text("detail").notNull(),
    currency: currency().notNull(),
    acquiredOn: calendarDate("acquired_on").notNull(),
    costMinor: money("cost_minor").notNull(),
    currentValueMinor: money("current_value_minor").notNull(),
    valuationNote: text("valuation_note").notNull(),
    /** The loan secured against it. Other loans may also point here through `loans.asset_id`. */
    loanId: ref("loan_id"),
    policyId: ref("policy_id"),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("physical_assets", t),
    sameUser("physical_assets_loan", t, t.loanId, loans),
    sameUser("physical_assets_policy", t, t.policyId, insurancePolicies),
    currencyCheck("physical_assets", t.currency),
    nonNegative("physical_assets", t.costMinor, t.currentValueMinor),
  ],
);

/* ───────────── Insurance ───────────── */

export const insurancePolicies = pgTable(
  "insurance_policies",
  {
    id: id(),
    userId: owner(),
    kind: text("kind").$type<Policy["kind"]>().notNull(),
    name: text("name").notNull(),
    insurer: text("insurer").notNull(),
    policyNo: text("policy_no").notNull(),
    currency: currency().notNull(),
    coverMinor: money("cover_minor").notNull(),
    /** Annual premium. */
    premiumMinor: money("premium_minor").notNull(),
    frequency: text("frequency").$type<Policy["frequency"]>().notNull(),
    startedOn: calendarDate("started_on").notNull(),
    renewsOn: calendarDate("renews_on").notNull(),
    insured: text("insured").notNull(),
    nominee: text("nominee"),
    assetId: ref("asset_id"),
    payFromAccountId: ref("pay_from_account_id"),
    features: text("features")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("insurance_policies", t),
    sameUser("insurance_policies_asset", t, t.assetId, physicalAssets),
    sameUser("insurance_policies_pay_from", t, t.payFromAccountId, ledgerAccounts),
    currencyCheck("insurance_policies", t.currency),
    nonNegative("insurance_policies", t.coverMinor, t.premiumMinor),
  ],
);

/* ───────────── Goals ───────────── */

export const goals = pgTable(
  "goals",
  {
    id: id(),
    userId: owner(),
    name: text("name").notNull(),
    kind: text("kind").$type<Goal["kind"]>().notNull(),
    currency: currency().notNull(),
    targetMinor: money("target_minor").notNull(),
    targetOn: calendarDate("target_on").notNull(),
    monthlyPlanMinor: money("monthly_plan_minor").notNull(),
    /** As entered, until the core computes it from progress against the plan. */
    status: text("status").$type<Goal["status"]>().notNull(),
    note: text("note").notNull().default(""),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [...ownedTable("goals", t), currencyCheck("goals", t.currency), nonNegative("goals", t.targetMinor, t.monthlyPlanMinor)],
);

/** The part of an account or holding earmarked for a goal. Exactly one of the two is set. */
export const goalAllocations = pgTable(
  "goal_allocations",
  {
    id: id(),
    userId: owner(),
    goalId: ref("goal_id").notNull(),
    ledgerAccountId: ref("ledger_account_id"),
    holdingId: ref("holding_id"),
    amountMinor: money("amount_minor").notNull(),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("goal_allocations", t),
    sameUser("goal_allocations_goal", t, t.goalId, goals),
    sameUser("goal_allocations_ledger_account", t, t.ledgerAccountId, ledgerAccounts),
    sameUser("goal_allocations_holding", t, t.holdingId, holdings),
    index("goal_allocations_goal_id_idx").on(t.goalId),
    nonNegative("goal_allocations", t.amountMinor),
    check("goal_allocations_one_resource_check", sql`num_nonnulls(${t.ledgerAccountId}, ${t.holdingId}) = 1`),
  ],
);

/* ───────────── Recurring commitments, bills and card statements ───────────── */

export const commitments = pgTable(
  "commitments",
  {
    id: id(),
    userId: owner(),
    name: text("name").notNull(),
    kind: text("kind").$type<CommitmentKind>().notNull(),
    currency: currency().notNull(),
    /** Expected amount: the latest one for variable bills. */
    amountMinor: money("amount_minor").notNull(),
    variable: boolean("variable").notNull(),
    cadence: text("cadence").$type<Commitment["cadence"]>().notNull(),
    day: smallint("day").notNull(),
    payFromAccountId: ref("pay_from_account_id").notNull(),
    autopay: boolean("autopay").notNull(),
    categoryId: ref("category_id").notNull(),
    ...linkColumns(),
    /** The first due date. The server schedules bills from it; without it, bills are recorded directly. */
    startsOn: calendarDate("starts_on"),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("commitments", t),
    sameUser("commitments_pay_from", t, t.payFromAccountId, ledgerAccounts),
    sameUser("commitments_category", t, t.categoryId, categories),
    ...linkConstraints("commitments", t),
    currencyCheck("commitments", t.currency),
    dayOfMonth("commitments_day", t.day),
    nonNegative("commitments", t.amountMinor),
  ],
);

/** A statement as the card issuer reported it. What is still owed comes from the payments recorded against its bill. */
export const cardStatements = pgTable(
  "card_statements",
  {
    id: id(),
    userId: owner(),
    accountId: ref("account_id").notNull(),
    currency: currency().notNull(),
    periodStartOn: calendarDate("period_start_on").notNull(),
    statementOn: calendarDate("statement_on").notNull(),
    dueOn: calendarDate("due_on").notNull(),
    amountMinor: money("amount_minor").notNull(),
    minimumDueMinor: money("minimum_due_minor"),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("card_statements", t),
    sameUser("card_statements_account", t, t.accountId, ledgerAccounts),
    uniqueIndex("card_statements_account_id_statement_on_key").on(t.accountId, t.statementOn).where(live(t)),
    currencyCheck("card_statements", t.currency),
    nonNegative("card_statements_minimum_due", t.minimumDueMinor),
    check("card_statements_dates_check", sql`${t.periodStartOn} <= ${t.statementOn} and ${t.statementOn} <= ${t.dueOn}`),
  ],
);

/**
 * One dated bill of a commitment. The server creates these on a schedule
 * (Article 7). Status is never stored: it comes from the payments linked
 * through `transactions.occurrence_id` and the user's "today".
 */
export const billOccurrences = pgTable(
  "bill_occurrences",
  {
    id: id(),
    userId: owner(),
    commitmentId: ref("commitment_id").notNull(),
    dueOn: calendarDate("due_on").notNull(),
    currency: currency().notNull(),
    expectedAmountMinor: money("expected_amount_minor").notNull(),
    /** For a card bill, the statement it settles. */
    statementId: ref("statement_id"),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("bill_occurrences", t),
    sameUser("bill_occurrences_commitment", t, t.commitmentId, commitments),
    sameUser("bill_occurrences_statement", t, t.statementId, cardStatements),
    uniqueIndex("bill_occurrences_commitment_id_due_on_key").on(t.commitmentId, t.dueOn).where(live(t)),
    uniqueIndex("bill_occurrences_statement_id_key").on(t.statementId).where(sql`${t.statementId} is not null and ${t.deletedAt} is null`),
    index("bill_occurrences_user_id_due_on_idx").on(t.userId, t.dueOn),
    currencyCheck("bill_occurrences", t.currency),
    nonNegative("bill_occurrences", t.expectedAmountMinor),
  ],
);

/* ───────────── Statement imports ───────────── */

/** What a commit added besides its transactions, so undoing it can take those away too. */
export interface ImportCreated {
  accounts: string[];
  categories: string[];
}

/**
 * A statement the user uploaded, read into tables of text, and the plan that
 * turns it into records (`@myfinancespace/core/imports`). It stays a draft
 * while the import agent and the user work out the plan. Once committed, its
 * transactions point back at it (`transactions.import_id`), so undoing the
 * import soft-deletes them together. The file is the user's own statement,
 * kept so the server, not the client, builds the records it commits.
 */
export const statementImports = pgTable(
  "statement_imports",
  {
    id: id(),
    userId: owner(),
    fileName: text("file_name").notNull(),
    format: text("format").$type<ImportFormat>().notNull(),
    status: text("status").$type<ImportStatus>().notNull().default("draft"),
    file: jsonb("file").$type<ImportFile>().notNull(),
    rowCount: integer("row_count").notNull(),
    readByModel: boolean("read_by_model").notNull().default(false),
    plan: jsonb("plan").$type<ImportPlan>().notNull(),
    created: jsonb("created").$type<ImportCreated>(),
    transactionCount: integer("transaction_count"),
    committedAt: instant("committed_at"),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("statement_imports", t),
    // Listed newest first; UUIDv7 ids sort by when they were made.
    index("statement_imports_user_id_id_idx").on(t.userId, t.id).where(live(t)),
    nonNegative("statement_imports", t.rowCount, t.transactionCount),
  ],
);

/* ───────────── Transactions ───────────── */

/**
 * The ledger. `amount_minor` is signed from `account_id`'s side: positive is
 * money in. For a transfer or card payment, the counterparty sees the
 * opposite sign. A payment is a new row, and undo soft-deletes it (Article 7).
 */
export const transactions = pgTable(
  "transactions",
  {
    id: id(),
    userId: owner(),
    accountId: ref("account_id").notNull(),
    occurredOn: calendarDate("occurred_on").notNull(),
    description: text("description").notNull(),
    currency: currency().notNull(),
    amountMinor: money("amount_minor").notNull(),
    type: text("type").$type<TxnType>().notNull(),
    categoryId: ref("category_id").notNull(),
    counterpartyAccountId: ref("counterparty_account_id"),
    method: text("method").$type<PaymentMethod>().notNull(),
    commitmentId: ref("commitment_id"),
    occurrenceId: ref("occurrence_id"),
    ...linkColumns(),
    note: text("note"),
    source: text("source").$type<Transaction["source"]>().notNull(),
    status: text("status").$type<Transaction["status"]>().notNull(),
    /** The statement import that added it. Undoing the import soft-deletes it. */
    importId: ref("import_id"),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("transactions", t),
    sameUser("transactions_account", t, t.accountId, ledgerAccounts),
    sameUser("transactions_counterparty", t, t.counterpartyAccountId, ledgerAccounts),
    sameUser("transactions_category", t, t.categoryId, categories),
    sameUser("transactions_commitment", t, t.commitmentId, commitments),
    sameUser("transactions_occurrence", t, t.occurrenceId, billOccurrences),
    sameUser("transactions_import", t, t.importId, statementImports),
    ...linkConstraints("transactions", t),
    // Scanned backwards for newest-first pages (occurred_on desc, id desc).
    index("transactions_user_id_occurred_on_idx").on(t.userId, t.occurredOn, t.id).where(live(t)),
    index("transactions_user_id_account_id_idx").on(t.userId, t.accountId, t.occurredOn),
    index("transactions_user_id_counterparty_idx").on(t.userId, t.counterpartyAccountId).where(sql`${t.counterpartyAccountId} is not null`),
    index("transactions_occurrence_id_idx").on(t.occurrenceId).where(sql`${t.occurrenceId} is not null`),
    index("transactions_import_id_idx").on(t.userId, t.importId).where(sql`${t.importId} is not null`),
    currencyCheck("transactions", t.currency),
    check("transactions_counterparty_check", sql`${t.counterpartyAccountId} is distinct from ${t.accountId}`),
  ],
);

/* ───────────── History ───────────── */

/** Month-end net worth, recorded by the server. Past market values cannot be recomputed, so this history is stored. */
export const netWorthSnapshots = pgTable(
  "net_worth_snapshots",
  {
    id: id(),
    userId: owner(),
    month: varchar("month", { length: 7 }).$type<MonthKey>().notNull(),
    currency: currency().notNull(),
    cashMinor: money("cash_minor").notNull(),
    investmentsMinor: money("investments_minor").notNull(),
    retirementMinor: money("retirement_minor").notNull(),
    realEstateMinor: money("real_estate_minor").notNull(),
    vehiclesMinor: money("vehicles_minor").notNull(),
    goldMinor: money("gold_minor").notNull(),
    liabilitiesMinor: money("liabilities_minor").notNull(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("net_worth_snapshots", t),
    uniqueIndex("net_worth_snapshots_user_id_month_key").on(t.userId, t.month).where(live(t)),
    currencyCheck("net_worth_snapshots", t.currency),
    check("net_worth_snapshots_month_check", sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  ],
);

/* ───────────── Card rewards ───────────── */

/** The issuer's latest rewards figures for a card. Money inside is in minor units. */
export type CardRewardsDetails =
  | {
      kind: "points";
      earnedLastStatement: number;
      expiry: { points: number; date: ISODate };
      quarter: { eligibleSpendMinor: number; targetMinor: number; voucherMinor: number; endsOn: ISODate };
    }
  | { kind: "cashback"; lastCredit: { amountMinor: number; date: ISODate }; creditedThisFYMinor: number };

export const cardRewards = pgTable(
  "card_rewards",
  {
    id: id(),
    userId: owner(),
    accountId: ref("account_id").notNull(),
    issuerUrl: text("issuer_url").notNull(),
    benefits: jsonb("benefits").$type<{ title: string; detail: string }[]>().notNull(),
    details: jsonb("details").$type<CardRewardsDetails>().notNull(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("card_rewards", t),
    sameUser("card_rewards_account", t, t.accountId, ledgerAccounts),
    uniqueIndex("card_rewards_account_id_key").on(t.accountId).where(live(t)),
  ],
);

/* ───────────── Employee equity ───────────── */

/** An ESOP grant or an ESPP offering period. Amounts are in the plan's own currency. */
export const equityPlans = pgTable(
  "equity_plans",
  {
    id: id(),
    userId: owner(),
    kind: text("kind").$type<EquityPlanKind>().notNull(),
    employer: text("employer").notNull(),
    name: text("name").notNull(),
    ticker: text("ticker"),
    exchange: text("exchange"),
    market: text("market").$type<EquityMarket>().notNull(),
    currency: currency().notNull(),
    // ESOP
    grantedOn: calendarDate("granted_on"),
    strikePrice: decimal("strike_price"),
    // ESPP
    startsOn: calendarDate("starts_on"),
    endsOn: calendarDate("ends_on"),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("equity_plans", t),
    currencyCheck("equity_plans", t.currency),
    check("equity_plans_esop_fields_check", sql`${t.kind} <> 'esop' or (${t.grantedOn} is not null and ${t.strikePrice} is not null)`),
    check("equity_plans_espp_fields_check", sql`${t.kind} <> 'espp' or (${t.startsOn} is not null and ${t.endsOn} is not null)`),
  ],
);

export const equityVestingTranches = pgTable(
  "equity_vesting_tranches",
  {
    id: id(),
    userId: owner(),
    planId: ref("plan_id").notNull(),
    vestsOn: calendarDate("vests_on").notNull(),
    expiresOn: calendarDate("expires_on").notNull(),
    options: decimal("options").notNull(),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("equity_vesting_tranches", t),
    sameUser("equity_vesting_tranches_plan", t, t.planId, equityPlans),
    unique("equity_vesting_tranches_plan_id_id_key").on(t.planId, t.id),
    nonNegative("equity_vesting_tranches", t.options),
  ],
);

export const equityPurchaseDates = pgTable(
  "equity_purchase_dates",
  {
    id: id(),
    userId: owner(),
    planId: ref("plan_id").notNull(),
    scheduledOn: calendarDate("scheduled_on").notNull(),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("equity_purchase_dates", t),
    sameUser("equity_purchase_dates_plan", t, t.planId, equityPlans),
    unique("equity_purchase_dates_plan_id_id_key").on(t.planId, t.id),
  ],
);

/** Exercises, contributions, purchases and sales. A tranche or purchase date it names must belong to the same plan. */
export const equityActivities = pgTable(
  "equity_activities",
  {
    id: id(),
    userId: owner(),
    planId: ref("plan_id").notNull(),
    kind: text("kind").$type<EquityActivity["kind"]>().notNull(),
    occurredOn: calendarDate("occurred_on").notNull(),
    trancheId: ref("tranche_id"),
    purchaseDateId: ref("purchase_date_id"),
    options: decimal("options"),
    shares: decimal("shares"),
    price: decimal("price"),
    amount: decimal("amount"),
    position: position(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("equity_activities", t),
    sameUser("equity_activities_plan", t, t.planId, equityPlans),
    foreignKey({
      name: "equity_activities_tranche_fk",
      columns: [t.planId, t.trancheId],
      foreignColumns: [equityVestingTranches.planId, equityVestingTranches.id],
    }),
    foreignKey({
      name: "equity_activities_purchase_date_fk",
      columns: [t.planId, t.purchaseDateId],
      foreignColumns: [equityPurchaseDates.planId, equityPurchaseDates.id],
    }),
    nonNegative("equity_activities", t.options, t.shares, t.price, t.amount),
    check(
      "equity_activities_fields_check",
      sql`(${t.kind} <> 'exercise' or (${t.trancheId} is not null and ${t.options} is not null and ${t.price} is not null))
        and (${t.kind} <> 'contribution' or ${t.amount} is not null)
        and (${t.kind} <> 'purchase' or (${t.purchaseDateId} is not null and ${t.shares} is not null and ${t.price} is not null))
        and (${t.kind} <> 'sale' or (${t.shares} is not null and ${t.price} is not null))`,
    ),
  ],
);

/** Share prices and exchange rates the user entered: one value per security or currency per day. */
export const equityMarketInputs = pgTable(
  "equity_market_inputs",
  {
    id: id(),
    userId: owner(),
    kind: text("kind").$type<EquityMarketInput["kind"]>().notNull(),
    key: text("key").notNull(),
    observedOn: calendarDate("observed_on").notNull(),
    value: decimal("value").notNull(),
    ...timestamps(),
  },
  (t): PgTableExtraConfigValue[] => [
    ...ownedTable("equity_market_inputs", t),
    uniqueIndex("equity_market_inputs_natural_key").on(t.userId, t.kind, t.key, t.observedOn).where(live(t)),
    check("equity_market_inputs_value_check", sql`${t.value} > 0`),
  ],
);
