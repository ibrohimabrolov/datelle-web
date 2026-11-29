CREATE TYPE "public"."subscription_method" AS ENUM('cash', 'card', 'transfer', 'payme', 'click');--> statement-breakpoint
CREATE TABLE "subscription_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"studio_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"method" "subscription_method" DEFAULT 'transfer' NOT NULL,
	"paid_on" date NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	CONSTRAINT "subscription_payments_amount_nonneg" CHECK ("subscription_payments"."amount" >= 0),
	CONSTRAINT "subscription_payments_period" CHECK ("subscription_payments"."period_to" >= "subscription_payments"."period_from")
);
--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_studio_id_studios_id_fk" FOREIGN KEY ("studio_id") REFERENCES "public"."studios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subscription_payments_studio_idx" ON "subscription_payments" USING btree ("studio_id","period_to");