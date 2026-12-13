CREATE TABLE "statement_imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"format" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"file" jsonb NOT NULL,
	"row_count" integer NOT NULL,
	"read_by_model" boolean DEFAULT false NOT NULL,
	"plan" jsonb NOT NULL,
	"created" jsonb,
	"transaction_count" integer,
	"committed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "statement_imports_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "statement_imports_non_negative_check" CHECK ("statement_imports"."row_count" >= 0 and "statement_imports"."transaction_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "import_id" uuid;--> statement-breakpoint
ALTER TABLE "statement_imports" ADD CONSTRAINT "statement_imports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "statement_imports_user_id_updated_at_idx" ON "statement_imports" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "statement_imports_user_id_id_idx" ON "statement_imports" USING btree ("user_id","id") WHERE "statement_imports"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_import_fk" FOREIGN KEY ("user_id","import_id") REFERENCES "public"."statement_imports"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transactions_import_id_idx" ON "transactions" USING btree ("user_id","import_id") WHERE "transactions"."import_id" is not null;