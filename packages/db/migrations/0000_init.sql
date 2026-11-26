CREATE TABLE "bill_occurrences" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"commitment_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"currency" varchar(3) NOT NULL,
	"expected_amount_minor" bigint NOT NULL,
	"statement_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "bill_occurrences_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "bill_occurrences_currency_check" CHECK ("bill_occurrences"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "bill_occurrences_non_negative_check" CHECK ("bill_occurrences"."expected_amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "card_rewards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"issuer_url" text NOT NULL,
	"benefits" jsonb NOT NULL,
	"details" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "card_rewards_user_id_id_key" UNIQUE("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "card_statements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"currency" varchar(3) NOT NULL,
	"period_start_on" date NOT NULL,
	"statement_on" date NOT NULL,
	"due_on" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	"minimum_due_minor" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "card_statements_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "card_statements_currency_check" CHECK ("card_statements"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "card_statements_minimum_due_non_negative_check" CHECK ("card_statements"."minimum_due_minor" >= 0),
	CONSTRAINT "card_statements_dates_check" CHECK ("card_statements"."period_start_on" <= "card_statements"."statement_on" and "card_statements"."statement_on" <= "card_statements"."due_on")
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category_group" text NOT NULL,
	"monthly_budget_minor" bigint,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "categories_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "categories_monthly_budget_non_negative_check" CHECK ("categories"."monthly_budget_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "commitments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"currency" varchar(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"variable" boolean NOT NULL,
	"cadence" text NOT NULL,
	"day" smallint NOT NULL,
	"pay_from_account_id" uuid NOT NULL,
	"autopay" boolean NOT NULL,
	"category_id" uuid NOT NULL,
	"link_account_id" uuid,
	"link_card_id" uuid,
	"link_loan_id" uuid,
	"link_holding_id" uuid,
	"link_asset_id" uuid,
	"link_policy_id" uuid,
	"link_goal_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "commitments_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "commitments_one_link_check" CHECK (num_nonnulls("commitments"."link_account_id", "commitments"."link_card_id", "commitments"."link_loan_id", "commitments"."link_holding_id", "commitments"."link_asset_id", "commitments"."link_policy_id", "commitments"."link_goal_id") <= 1),
	CONSTRAINT "commitments_currency_check" CHECK ("commitments"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "commitments_day_check" CHECK ("commitments"."day" between 1 and 31),
	CONSTRAINT "commitments_non_negative_check" CHECK ("commitments"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "equity_activities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"occurred_on" date NOT NULL,
	"tranche_id" uuid,
	"purchase_date_id" uuid,
	"options" numeric(20, 8),
	"shares" numeric(20, 8),
	"price" numeric(20, 8),
	"amount" numeric(20, 8),
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "equity_activities_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "equity_activities_non_negative_check" CHECK ("equity_activities"."options" >= 0 and "equity_activities"."shares" >= 0 and "equity_activities"."price" >= 0 and "equity_activities"."amount" >= 0),
	CONSTRAINT "equity_activities_fields_check" CHECK (("equity_activities"."kind" <> 'exercise' or ("equity_activities"."tranche_id" is not null and "equity_activities"."options" is not null and "equity_activities"."price" is not null))
        and ("equity_activities"."kind" <> 'contribution' or "equity_activities"."amount" is not null)
        and ("equity_activities"."kind" <> 'purchase' or ("equity_activities"."purchase_date_id" is not null and "equity_activities"."shares" is not null and "equity_activities"."price" is not null))
        and ("equity_activities"."kind" <> 'sale' or ("equity_activities"."shares" is not null and "equity_activities"."price" is not null)))
);
--> statement-breakpoint
CREATE TABLE "equity_market_inputs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"observed_on" date NOT NULL,
	"value" numeric(20, 8) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "equity_market_inputs_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "equity_market_inputs_value_check" CHECK ("equity_market_inputs"."value" > 0)
);
--> statement-breakpoint
CREATE TABLE "equity_plans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"employer" text NOT NULL,
	"name" text NOT NULL,
	"ticker" text,
	"exchange" text,
	"market" text NOT NULL,
	"currency" varchar(3) NOT NULL,
	"granted_on" date,
	"strike_price" numeric(20, 8),
	"starts_on" date,
	"ends_on" date,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "equity_plans_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "equity_plans_currency_check" CHECK ("equity_plans"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "equity_plans_esop_fields_check" CHECK ("equity_plans"."kind" <> 'esop' or ("equity_plans"."granted_on" is not null and "equity_plans"."strike_price" is not null)),
	CONSTRAINT "equity_plans_espp_fields_check" CHECK ("equity_plans"."kind" <> 'espp' or ("equity_plans"."starts_on" is not null and "equity_plans"."ends_on" is not null))
);
--> statement-breakpoint
CREATE TABLE "equity_purchase_dates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"scheduled_on" date NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "equity_purchase_dates_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "equity_purchase_dates_plan_id_id_key" UNIQUE("plan_id","id")
);
--> statement-breakpoint
CREATE TABLE "equity_vesting_tranches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"vests_on" date NOT NULL,
	"expires_on" date NOT NULL,
	"options" numeric(20, 8) NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "equity_vesting_tranches_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "equity_vesting_tranches_plan_id_id_key" UNIQUE("plan_id","id"),
	CONSTRAINT "equity_vesting_tranches_non_negative_check" CHECK ("equity_vesting_tranches"."options" >= 0)
);
--> statement-breakpoint
CREATE TABLE "goal_allocations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"goal_id" uuid NOT NULL,
	"ledger_account_id" uuid,
	"holding_id" uuid,
	"amount_minor" bigint NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "goal_allocations_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "goal_allocations_non_negative_check" CHECK ("goal_allocations"."amount_minor" >= 0),
	CONSTRAINT "goal_allocations_one_resource_check" CHECK (num_nonnulls("goal_allocations"."ledger_account_id", "goal_allocations"."holding_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "goals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"currency" varchar(3) NOT NULL,
	"target_minor" bigint NOT NULL,
	"target_on" date NOT NULL,
	"monthly_plan_minor" bigint NOT NULL,
	"status" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "goals_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "goals_currency_check" CHECK ("goals"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "goals_non_negative_check" CHECK ("goals"."target_minor" >= 0 and "goals"."monthly_plan_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "holdings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"asset_class" text NOT NULL,
	"holding_type" text NOT NULL,
	"name" text NOT NULL,
	"symbol" text,
	"platform" text NOT NULL,
	"currency" varchar(3) NOT NULL,
	"units" numeric(20, 8),
	"avg_cost" numeric(20, 8),
	"price" numeric(20, 8),
	"invested_minor" bigint NOT NULL,
	"current_value_minor" bigint NOT NULL,
	"valued_on" date NOT NULL,
	"day_change_pct" numeric(9, 4),
	"xirr" numeric(9, 4),
	"goal_id" uuid,
	"lock_in" text,
	"note" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "holdings_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "holdings_currency_check" CHECK ("holdings"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "holdings_non_negative_check" CHECK ("holdings"."units" >= 0 and "holdings"."avg_cost" >= 0 and "holdings"."price" >= 0 and "holdings"."invested_minor" >= 0 and "holdings"."current_value_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "insurance_policies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"insurer" text NOT NULL,
	"policy_no" text NOT NULL,
	"currency" varchar(3) NOT NULL,
	"cover_minor" bigint NOT NULL,
	"premium_minor" bigint NOT NULL,
	"frequency" text NOT NULL,
	"started_on" date NOT NULL,
	"renews_on" date NOT NULL,
	"insured" text NOT NULL,
	"nominee" text,
	"asset_id" uuid,
	"pay_from_account_id" uuid,
	"features" text[] DEFAULT '{}'::text[] NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "insurance_policies_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "insurance_policies_currency_check" CHECK ("insurance_policies"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "insurance_policies_non_negative_check" CHECK ("insurance_policies"."cover_minor" >= 0 and "insurance_policies"."premium_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ledger_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"institution" text NOT NULL,
	"mask" text,
	"currency" varchar(3) NOT NULL,
	"opening_balance_minor" bigint DEFAULT 0 NOT NULL,
	"opening_balance_on" date NOT NULL,
	"opened_on" date,
	"role" text,
	"liquid" boolean,
	"goal_id" uuid,
	"interest_rate" numeric(9, 4),
	"principal_minor" bigint,
	"maturity_on" date,
	"maturity_amount_minor" bigint,
	"installment_minor" bigint,
	"installments_paid" smallint,
	"installments_total" smallint,
	"network" text,
	"credit_limit_minor" bigint,
	"statement_day" smallint,
	"due_day" smallint,
	"reward_points" integer,
	"autopay_from_account_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "ledger_accounts_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "ledger_accounts_currency_check" CHECK ("ledger_accounts"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "ledger_accounts_statement_day_check" CHECK ("ledger_accounts"."statement_day" between 1 and 31),
	CONSTRAINT "ledger_accounts_due_day_check" CHECK ("ledger_accounts"."due_day" between 1 and 31),
	CONSTRAINT "ledger_accounts_non_negative_check" CHECK ("ledger_accounts"."principal_minor" >= 0 and "ledger_accounts"."maturity_amount_minor" >= 0 and "ledger_accounts"."installment_minor" >= 0 and "ledger_accounts"."credit_limit_minor" >= 0 and "ledger_accounts"."reward_points" >= 0),
	CONSTRAINT "ledger_accounts_cash_fields_check" CHECK ("ledger_accounts"."kind" = 'credit_card' or ("ledger_accounts"."opened_on" is not null and "ledger_accounts"."role" is not null and "ledger_accounts"."liquid" is not null)),
	CONSTRAINT "ledger_accounts_card_fields_check" CHECK ("ledger_accounts"."kind" <> 'credit_card' or ("ledger_accounts"."network" is not null and "ledger_accounts"."mask" is not null and "ledger_accounts"."credit_limit_minor" is not null and "ledger_accounts"."statement_day" is not null and "ledger_accounts"."due_day" is not null and "ledger_accounts"."reward_points" is not null))
);
--> statement-breakpoint
CREATE TABLE "loans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"lender" text NOT NULL,
	"mask" text,
	"currency" varchar(3) NOT NULL,
	"principal_minor" bigint NOT NULL,
	"rate" numeric(9, 4) NOT NULL,
	"rate_type" text NOT NULL,
	"tenure_months" smallint NOT NULL,
	"emi_minor" bigint NOT NULL,
	"emi_day" smallint NOT NULL,
	"first_emi_on" date NOT NULL,
	"debit_account_id" uuid NOT NULL,
	"asset_id" uuid,
	"note" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "loans_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "loans_currency_check" CHECK ("loans"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "loans_emi_day_check" CHECK ("loans"."emi_day" between 1 and 31),
	CONSTRAINT "loans_non_negative_check" CHECK ("loans"."principal_minor" >= 0 and "loans"."emi_minor" >= 0 and "loans"."rate" >= 0),
	CONSTRAINT "loans_tenure_months_check" CHECK ("loans"."tenure_months" > 0)
);
--> statement-breakpoint
CREATE TABLE "net_worth_snapshots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"month" varchar(7) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"cash_minor" bigint NOT NULL,
	"investments_minor" bigint NOT NULL,
	"retirement_minor" bigint NOT NULL,
	"real_estate_minor" bigint NOT NULL,
	"vehicles_minor" bigint NOT NULL,
	"gold_minor" bigint NOT NULL,
	"liabilities_minor" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "net_worth_snapshots_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "net_worth_snapshots_currency_check" CHECK ("net_worth_snapshots"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "net_worth_snapshots_month_check" CHECK ("net_worth_snapshots"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "physical_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"detail" text NOT NULL,
	"currency" varchar(3) NOT NULL,
	"acquired_on" date NOT NULL,
	"cost_minor" bigint NOT NULL,
	"current_value_minor" bigint NOT NULL,
	"valuation_note" text NOT NULL,
	"loan_id" uuid,
	"policy_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "physical_assets_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "physical_assets_currency_check" CHECK ("physical_assets"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "physical_assets_non_negative_check" CHECK ("physical_assets"."cost_minor" >= 0 and "physical_assets"."current_value_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sips" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"holding_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"currency" varchar(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"day" smallint NOT NULL,
	"debit_account_id" uuid NOT NULL,
	"started_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "sips_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "sips_currency_check" CHECK ("sips"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "sips_day_check" CHECK ("sips"."day" between 1 and 31),
	CONSTRAINT "sips_amount_check" CHECK ("sips"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"occurred_on" date NOT NULL,
	"description" text NOT NULL,
	"currency" varchar(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"type" text NOT NULL,
	"category_id" uuid NOT NULL,
	"counterparty_account_id" uuid,
	"method" text NOT NULL,
	"commitment_id" uuid,
	"occurrence_id" uuid,
	"link_account_id" uuid,
	"link_card_id" uuid,
	"link_loan_id" uuid,
	"link_holding_id" uuid,
	"link_asset_id" uuid,
	"link_policy_id" uuid,
	"link_goal_id" uuid,
	"note" text,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "transactions_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "transactions_one_link_check" CHECK (num_nonnulls("transactions"."link_account_id", "transactions"."link_card_id", "transactions"."link_loan_id", "transactions"."link_holding_id", "transactions"."link_asset_id", "transactions"."link_policy_id", "transactions"."link_goal_id") <= 1),
	CONSTRAINT "transactions_currency_check" CHECK ("transactions"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "transactions_counterparty_check" CHECK ("transactions"."counterparty_account_id" is distinct from "transactions"."account_id")
);
--> statement-breakpoint
CREATE TABLE "user_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"number_system" text DEFAULT 'indian' NOT NULL,
	"compact_figures" boolean DEFAULT true NOT NULL,
	"fy_start_month" smallint DEFAULT 4 NOT NULL,
	"week_start" smallint DEFAULT 1 NOT NULL,
	"bill_reminder_days" smallint DEFAULT 7 NOT NULL,
	"budget_alert_at" smallint DEFAULT 90 NOT NULL,
	"default_txn_period" text DEFAULT 'month' NOT NULL,
	"show_paise" boolean DEFAULT false NOT NULL,
	"transcription_model" text DEFAULT 'groq/whisper-large-v3-turbo' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_preferences_fy_start_month_check" CHECK ("user_preferences"."fy_start_month" between 1 and 12),
	CONSTRAINT "user_preferences_week_start_check" CHECK ("user_preferences"."week_start" between 0 and 6),
	CONSTRAINT "user_preferences_bill_reminder_days_check" CHECK ("user_preferences"."bill_reminder_days" >= 0),
	CONSTRAINT "user_preferences_budget_alert_at_check" CHECK ("user_preferences"."budget_alert_at" > 0)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"email" text,
	"city" text,
	"employer" text,
	"job_title" text,
	"base_currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"time_zone" text DEFAULT 'Asia/Kolkata' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "users_base_currency_check" CHECK ("users"."base_currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "bill_occurrences" ADD CONSTRAINT "bill_occurrences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_occurrences" ADD CONSTRAINT "bill_occurrences_commitment_fk" FOREIGN KEY ("user_id","commitment_id") REFERENCES "public"."commitments"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_occurrences" ADD CONSTRAINT "bill_occurrences_statement_fk" FOREIGN KEY ("user_id","statement_id") REFERENCES "public"."card_statements"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_rewards" ADD CONSTRAINT "card_rewards_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_rewards" ADD CONSTRAINT "card_rewards_account_fk" FOREIGN KEY ("user_id","account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_statements" ADD CONSTRAINT "card_statements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_statements" ADD CONSTRAINT "card_statements_account_fk" FOREIGN KEY ("user_id","account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_pay_from_fk" FOREIGN KEY ("user_id","pay_from_account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_category_fk" FOREIGN KEY ("user_id","category_id") REFERENCES "public"."categories"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_link_account_fk" FOREIGN KEY ("user_id","link_account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_link_card_fk" FOREIGN KEY ("user_id","link_card_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_link_loan_fk" FOREIGN KEY ("user_id","link_loan_id") REFERENCES "public"."loans"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_link_holding_fk" FOREIGN KEY ("user_id","link_holding_id") REFERENCES "public"."holdings"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_link_asset_fk" FOREIGN KEY ("user_id","link_asset_id") REFERENCES "public"."physical_assets"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_link_policy_fk" FOREIGN KEY ("user_id","link_policy_id") REFERENCES "public"."insurance_policies"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitments" ADD CONSTRAINT "commitments_link_goal_fk" FOREIGN KEY ("user_id","link_goal_id") REFERENCES "public"."goals"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equity_activities" ADD CONSTRAINT "equity_activities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equity_activities" ADD CONSTRAINT "equity_activities_plan_fk" FOREIGN KEY ("user_id","plan_id") REFERENCES "public"."equity_plans"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equity_activities" ADD CONSTRAINT "equity_activities_tranche_fk" FOREIGN KEY ("plan_id","tranche_id") REFERENCES "public"."equity_vesting_tranches"("plan_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equity_activities" ADD CONSTRAINT "equity_activities_purchase_date_fk" FOREIGN KEY ("plan_id","purchase_date_id") REFERENCES "public"."equity_purchase_dates"("plan_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equity_market_inputs" ADD CONSTRAINT "equity_market_inputs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equity_plans" ADD CONSTRAINT "equity_plans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equity_purchase_dates" ADD CONSTRAINT "equity_purchase_dates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equity_purchase_dates" ADD CONSTRAINT "equity_purchase_dates_plan_fk" FOREIGN KEY ("user_id","plan_id") REFERENCES "public"."equity_plans"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equity_vesting_tranches" ADD CONSTRAINT "equity_vesting_tranches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equity_vesting_tranches" ADD CONSTRAINT "equity_vesting_tranches_plan_fk" FOREIGN KEY ("user_id","plan_id") REFERENCES "public"."equity_plans"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_allocations" ADD CONSTRAINT "goal_allocations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_allocations" ADD CONSTRAINT "goal_allocations_goal_fk" FOREIGN KEY ("user_id","goal_id") REFERENCES "public"."goals"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_allocations" ADD CONSTRAINT "goal_allocations_ledger_account_fk" FOREIGN KEY ("user_id","ledger_account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_allocations" ADD CONSTRAINT "goal_allocations_holding_fk" FOREIGN KEY ("user_id","holding_id") REFERENCES "public"."holdings"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holdings" ADD CONSTRAINT "holdings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holdings" ADD CONSTRAINT "holdings_goal_fk" FOREIGN KEY ("user_id","goal_id") REFERENCES "public"."goals"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD CONSTRAINT "insurance_policies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD CONSTRAINT "insurance_policies_asset_fk" FOREIGN KEY ("user_id","asset_id") REFERENCES "public"."physical_assets"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD CONSTRAINT "insurance_policies_pay_from_fk" FOREIGN KEY ("user_id","pay_from_account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_goal_fk" FOREIGN KEY ("user_id","goal_id") REFERENCES "public"."goals"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_autopay_from_fk" FOREIGN KEY ("user_id","autopay_from_account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_debit_account_fk" FOREIGN KEY ("user_id","debit_account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_asset_fk" FOREIGN KEY ("user_id","asset_id") REFERENCES "public"."physical_assets"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "net_worth_snapshots" ADD CONSTRAINT "net_worth_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_assets" ADD CONSTRAINT "physical_assets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_assets" ADD CONSTRAINT "physical_assets_loan_fk" FOREIGN KEY ("user_id","loan_id") REFERENCES "public"."loans"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_assets" ADD CONSTRAINT "physical_assets_policy_fk" FOREIGN KEY ("user_id","policy_id") REFERENCES "public"."insurance_policies"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sips" ADD CONSTRAINT "sips_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sips" ADD CONSTRAINT "sips_holding_fk" FOREIGN KEY ("user_id","holding_id") REFERENCES "public"."holdings"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sips" ADD CONSTRAINT "sips_debit_account_fk" FOREIGN KEY ("user_id","debit_account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_fk" FOREIGN KEY ("user_id","account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_counterparty_fk" FOREIGN KEY ("user_id","counterparty_account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_fk" FOREIGN KEY ("user_id","category_id") REFERENCES "public"."categories"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_commitment_fk" FOREIGN KEY ("user_id","commitment_id") REFERENCES "public"."commitments"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_occurrence_fk" FOREIGN KEY ("user_id","occurrence_id") REFERENCES "public"."bill_occurrences"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_link_account_fk" FOREIGN KEY ("user_id","link_account_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_link_card_fk" FOREIGN KEY ("user_id","link_card_id") REFERENCES "public"."ledger_accounts"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_link_loan_fk" FOREIGN KEY ("user_id","link_loan_id") REFERENCES "public"."loans"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_link_holding_fk" FOREIGN KEY ("user_id","link_holding_id") REFERENCES "public"."holdings"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_link_asset_fk" FOREIGN KEY ("user_id","link_asset_id") REFERENCES "public"."physical_assets"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_link_policy_fk" FOREIGN KEY ("user_id","link_policy_id") REFERENCES "public"."insurance_policies"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_link_goal_fk" FOREIGN KEY ("user_id","link_goal_id") REFERENCES "public"."goals"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_occurrences_user_id_updated_at_idx" ON "bill_occurrences" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "bill_occurrences_commitment_id_due_on_key" ON "bill_occurrences" USING btree ("commitment_id","due_on") WHERE "bill_occurrences"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "bill_occurrences_statement_id_key" ON "bill_occurrences" USING btree ("statement_id") WHERE "bill_occurrences"."statement_id" is not null and "bill_occurrences"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "bill_occurrences_user_id_due_on_idx" ON "bill_occurrences" USING btree ("user_id","due_on");--> statement-breakpoint
CREATE INDEX "card_rewards_user_id_updated_at_idx" ON "card_rewards" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "card_rewards_account_id_key" ON "card_rewards" USING btree ("account_id") WHERE "card_rewards"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "card_statements_user_id_updated_at_idx" ON "card_statements" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "card_statements_account_id_statement_on_key" ON "card_statements" USING btree ("account_id","statement_on") WHERE "card_statements"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "categories_user_id_updated_at_idx" ON "categories" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "categories_user_id_name_key" ON "categories" USING btree ("user_id","name") WHERE "categories"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "commitments_user_id_updated_at_idx" ON "commitments" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "equity_activities_user_id_updated_at_idx" ON "equity_activities" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "equity_market_inputs_user_id_updated_at_idx" ON "equity_market_inputs" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "equity_market_inputs_natural_key" ON "equity_market_inputs" USING btree ("user_id","kind","key","observed_on") WHERE "equity_market_inputs"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "equity_plans_user_id_updated_at_idx" ON "equity_plans" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "equity_purchase_dates_user_id_updated_at_idx" ON "equity_purchase_dates" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "equity_vesting_tranches_user_id_updated_at_idx" ON "equity_vesting_tranches" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "goal_allocations_user_id_updated_at_idx" ON "goal_allocations" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "goal_allocations_goal_id_idx" ON "goal_allocations" USING btree ("goal_id");--> statement-breakpoint
CREATE INDEX "goals_user_id_updated_at_idx" ON "goals" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "holdings_user_id_updated_at_idx" ON "holdings" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "insurance_policies_user_id_updated_at_idx" ON "insurance_policies" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "ledger_accounts_user_id_updated_at_idx" ON "ledger_accounts" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "loans_user_id_updated_at_idx" ON "loans" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "net_worth_snapshots_user_id_updated_at_idx" ON "net_worth_snapshots" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "net_worth_snapshots_user_id_month_key" ON "net_worth_snapshots" USING btree ("user_id","month") WHERE "net_worth_snapshots"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "physical_assets_user_id_updated_at_idx" ON "physical_assets" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "sips_user_id_updated_at_idx" ON "sips" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "transactions_user_id_updated_at_idx" ON "transactions" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "transactions_user_id_occurred_on_idx" ON "transactions" USING btree ("user_id","occurred_on","id") WHERE "transactions"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "transactions_user_id_account_id_idx" ON "transactions" USING btree ("user_id","account_id","occurred_on");--> statement-breakpoint
CREATE INDEX "transactions_user_id_counterparty_idx" ON "transactions" USING btree ("user_id","counterparty_account_id") WHERE "transactions"."counterparty_account_id" is not null;--> statement-breakpoint
CREATE INDEX "transactions_occurrence_id_idx" ON "transactions" USING btree ("occurrence_id") WHERE "transactions"."occurrence_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_key" ON "users" USING btree ("email") WHERE "users"."email" is not null and "users"."deleted_at" is null;