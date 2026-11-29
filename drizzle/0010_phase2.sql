CREATE TYPE "public"."prop_fix_kind" AS ENUM('rent', 'agreed');--> statement-breakpoint
CREATE TABLE "prop_fixes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_id" uuid NOT NULL,
	"prop_id" uuid NOT NULL,
	"day" date NOT NULL,
	"kind" "prop_fix_kind" NOT NULL,
	"qty" integer NOT NULL,
	"expense_id" uuid,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "prop_fixes_qty" CHECK ("prop_fixes"."qty" > 0)
);
--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "telegram_id" bigint;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "linked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "link_token_hash" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "link_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_staff" ADD COLUMN "notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_staff" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_staff" ADD COLUMN "declined_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_staff" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "prop_fixes" ADD CONSTRAINT "prop_fixes_studio_id_studios_id_fk" FOREIGN KEY ("studio_id") REFERENCES "public"."studios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prop_fixes" ADD CONSTRAINT "prop_fixes_prop_id_props_id_fk" FOREIGN KEY ("prop_id") REFERENCES "public"."props"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prop_fixes" ADD CONSTRAINT "prop_fixes_expense_id_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prop_fixes" ADD CONSTRAINT "prop_fixes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prop_fixes_prop_day_idx" ON "prop_fixes" USING btree ("prop_id","day");--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_link_token_hash_unique" UNIQUE("link_token_hash");