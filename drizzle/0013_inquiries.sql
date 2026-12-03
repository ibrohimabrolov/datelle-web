ALTER TYPE "public"."order_status" ADD VALUE 'inquiry';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "source_note" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "hold_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "lost_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "lost_reason" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "converted_at" timestamp with time zone;