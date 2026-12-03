CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"title" text NOT NULL,
	"detail" text,
	"qty" integer DEFAULT 1 NOT NULL,
	"unit_price" bigint NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_items_qty_range" CHECK ("order_items"."qty" between 1 and 100000),
	CONSTRAINT "order_items_price_nonneg" CHECK ("order_items"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "order_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"token" text NOT NULL,
	"lang" text DEFAULT 'uz' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"view_count" integer DEFAULT 0 NOT NULL,
	"first_viewed_at" timestamp with time zone,
	"last_viewed_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"meta" jsonb,
	CONSTRAINT "order_links_token_unique" UNIQUE("token"),
	CONSTRAINT "order_links_kind" CHECK ("order_links"."kind" in ('offer', 'crew')),
	CONSTRAINT "order_links_lang" CHECK ("order_links"."lang" in ('uz', 'ru'))
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "deposit" bigint;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_links" ADD CONSTRAINT "order_links_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_links" ADD CONSTRAINT "order_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_items_order_idx" ON "order_items" USING btree ("order_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "order_links_live" ON "order_links" USING btree ("order_id","kind") WHERE revoked_at is null;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_deposit_nonneg" CHECK ("orders"."deposit" is null or "orders"."deposit" >= 0);