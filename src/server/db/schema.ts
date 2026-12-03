import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint, boolean, check, customType, date, index, integer, jsonb, numeric, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/* ───────────────────────────────────────────────
   Floreal — Postgres schema (v1)
   Money: integer soʻm (bigint). Dates: `date` in Asia/Tashkent.
   ─────────────────────────────────────────────── */

export const userRole = pgEnum("user_role", ["client", "vendor", "admin"]);
export const category = pgEnum("category", ["dekor", "floristika"]);
export const vendorStatus = pgEnum("vendor_status", ["active", "hidden"]);
export const requestType = pgEnum("request_type", ["booking", "quote"]);
export const requestStatus = pgEnum("request_status", [
  "pending", // client sent, waiting for vendor
  "confirmed", // vendor accepted, waiting for deposit
  "declined", // vendor said no
  "expired", // vendor did not answer in time
  "cancelled", // client withdrew
  "paid", // deposit received — date locked
  "completed",
]);
export const actor = pgEnum("actor", ["client", "vendor", "system", "admin"]);
export const applicationStatus = pgEnum("application_status", ["new", "reviewing", "approved", "rejected"]);
export const sessionScope = pgEnum("session_scope", ["site", "panel"]);

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  phone: text("phone").unique(), // +998XXXXXXXXX — null for Telegram-only (Floreal) users
  name: text("name"),
  telegramId: bigint("telegram_id", { mode: "number" }).unique(),
  telegramUsername: text("telegram_username"),
  photoUrl: text("photo_url"),
  role: userRole("role").notNull().default("client"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(), // sha256(token) — raw token lives only in the cookie
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    userAgent: text("user_agent"),
    /* "site" = marketplace (dt_session), "panel" = Floreal (dt_panel). A token never works in the other area. */
    scope: sessionScope("scope").notNull().default("site"),
  },
  (t) => [index("sessions_user_idx").on(t.userId), index("sessions_expires_idx").on(t.expiresAt)],
);

export const otpCodes = pgTable(
  "otp_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    phone: text("phone").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: ts("expires_at").notNull(),
    consumedAt: ts("consumed_at"),
    ip: text("ip"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("otp_phone_created_idx").on(t.phone, t.createdAt)],
);

export const vendors = pgTable(
  "vendors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    category: category("category").notNull(),
    district: text("district").notNull(),
    rating: numeric("rating", { precision: 2, scale: 1, mode: "number" }).notNull().default(0),
    reviewsCount: integer("reviews_count").notNull().default(0),
    priceFrom: bigint("price_from", { mode: "number" }).notNull(),
    responseHours: integer("response_hours").notNull().default(2),
    verified: boolean("verified").notNull().default(false),
    completedCount: integer("completed_count").notNull().default(0),
    events: text("events").array().notNull().default(sql`'{}'::text[]`),
    dailyCapacity: integer("daily_capacity").notNull().default(3),
    rank: integer("rank").notNull().default(1000),
    imageKey: text("image_key").notNull(), // maps to a bundled asset until uploads exist
    about: text("about").notNull().default(""),
    ownerId: uuid("owner_id").references(() => users.id),
    status: vendorStatus("status").notNull().default("active"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("vendors_cat_status_idx").on(t.category, t.status)],
);

export const packages = pgTable(
  "packages",
  {
    id: text("id").primaryKey(),
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    includes: text("includes").notNull().default(""),
    price: bigint("price", { mode: "number" }).notNull(),
    depositPct: integer("deposit_pct").notNull().default(30),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [index("packages_vendor_idx").on(t.vendorId)],
);

/* One row per vendor per day that differs from "empty day with default capacity". */
export const vendorDays = pgTable(
  "vendor_days",
  {
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    booked: integer("booked").notNull().default(0),
    blocked: boolean("blocked").notNull().default(false), // vendor closed the day (offline booking, holiday)
  },
  (t) => [primaryKey({ columns: [t.vendorId, t.day] }), index("vendor_days_day_idx").on(t.day)],
);

export const requests = pgTable(
  "requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(), // DT-B-1042 — shown to humans
    type: requestType("type").notNull(),
    status: requestStatus("status").notNull().default("pending"),
    userId: uuid("user_id").notNull().references(() => users.id),
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id),
    packageId: text("package_id").references(() => packages.id),
    eventDate: date("event_date", { mode: "string" }).notNull(),
    eventType: text("event_type"),
    guests: integer("guests"),
    venue: text("venue"),
    budget: text("budget"),
    notes: text("notes"),
    contactName: text("contact_name").notNull(),
    contactPhone: text("contact_phone").notNull(),
    price: bigint("price", { mode: "number" }), // snapshot at request time
    deposit: bigint("deposit", { mode: "number" }),
    respondBy: ts("respond_by").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("requests_user_idx").on(t.userId, t.createdAt),
    index("requests_vendor_day_idx").on(t.vendorId, t.eventDate),
    // one open request per client/vendor/date — stops double taps and spam
    uniqueIndex("requests_open_unique")
      .on(t.userId, t.vendorId, t.eventDate)
      .where(sql`status in ('pending','confirmed','paid')`),
  ],
);

export const requestEvents = pgTable(
  "request_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestId: uuid("request_id").notNull().references(() => requests.id, { onDelete: "cascade" }),
    fromStatus: requestStatus("from_status"),
    toStatus: requestStatus("to_status").notNull(),
    actor: actor("actor").notNull(),
    note: text("note"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("request_events_req_idx").on(t.requestId)],
);

export const partnerApplications = pgTable("partner_applications", {
  id: uuid("id").primaryKey().defaultRandom(),
  studioName: text("studio_name").notNull(),
  category: category("category").notNull(),
  district: text("district").notNull(),
  instagram: text("instagram"),
  legalForm: text("legal_form").notNull(),
  contactName: text("contact_name").notNull(),
  phone: text("phone").notNull(),
  status: applicationStatus("status").notNull().default("new"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const leads = pgTable("leads", {
  id: uuid("id").primaryKey().defaultRandom(),
  phone: text("phone").notNull(),
  eventDate: date("event_date", { mode: "string" }),
  context: jsonb("context").$type<Record<string, unknown>>(),
  handled: boolean("handled").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/* Fixed-window counters — work across serverless instances */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: ts("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

/* ───────────────────────────────────────────────
   Floreal — internal tool for studios (claude/Floreal-STUDIO-TECH.md §2)
   Multi-tenant: every row belongs to a studio. Derived numbers (balance, day load,
   dashboard) are always computed from orders + order_payments — no counters, no drift.
   ─────────────────────────────────────────────── */

export const studioPlan = pgEnum("studio_plan", ["founding", "standard"]);
export const memberRole = pgEnum("member_role", ["owner", "manager"]);
/* inquiry = a lead (Soʻrovlar): no money yet, may hold its date for a few days (hold_until) */
export const orderStatus = pgEnum("order_status", ["active", "done", "cancelled", "inquiry"]);
export const paymentMethod = pgEnum("payment_method", ["cash", "card", "transfer"]);

export const studios = pgTable(
  "studios",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    category: category("category").notNull(),
    dailyCapacity: integer("daily_capacity").notNull().default(3),
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }), // future link to the marketplace
    plan: studioPlan("plan").notNull().default("founding"),
    trialEndsAt: date("trial_ends_at", { mode: "string" }),
    logoFileId: uuid("logo_file_id").references((): AnyPgColumn => files.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [check("studios_capacity_range", sql`${t.dailyCapacity} between 1 and 20`)],
);

export const studioMembers = pgTable(
  "studio_members",
  {
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull(),
    remindersOn: boolean("reminders_on").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.studioId, t.userId] }),
    index("studio_members_user_idx").on(t.userId),
    // exactly one owner per studio
    uniqueIndex("studio_members_one_owner").on(t.studioId).where(sql`role = 'owner'`),
  ],
);

export const studioInvites = pgTable(
  "studio_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull().default("manager"),
    tokenHash: text("token_hash").notNull().unique(), // sha256 — raw token only in the link
    createdBy: uuid("created_by").notNull().references(() => users.id),
    expiresAt: ts("expires_at").notNull(),
    usedBy: uuid("used_by").references(() => users.id),
    usedAt: ts("used_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("studio_invites_studio_idx").on(t.studioId)],
);

/* Row only for a day that differs from "open". */
export const studioDays = pgTable(
  "studio_days",
  {
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    blocked: boolean("blocked").notNull().default(false),
    reason: text("reason"), // tamir | dam | shaxsiy | boshqa (DAY_REASONS)
    note: text("note"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.studioId, t.day] }),
    check("studio_days_reason", sql`${t.reason} is null or ${t.reason} in ('tamir', 'dam', 'shaxsiy', 'boshqa')`),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    code: text("code").notNull().unique(), // DS-104271 — shown to humans
    eventDate: date("event_date", { mode: "string" }).notNull(),
    eventType: text("event_type").notNull(), // EVENT_TYPES slug; validated in the API, text so studios can grow the list
    venue: text("venue"),
    guests: integer("guests"),
    clientName: text("client_name").notNull(),
    clientPhone: text("client_phone").notNull(),
    total: bigint("total", { mode: "number" }).notNull(), // = sum of order_items while the order has any
    deposit: bigint("deposit", { mode: "number" }), // avans the studio asks for in the client offer
    status: orderStatus("status").notNull().default("active"),
    notes: text("notes"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    cancelledAt: ts("cancelled_at"),
    /* Soʻrovlar (v1.1 · 12) */
    source: text("source"), // telegram | instagram | tavsiya | qongiroq | boshqa (INQUIRY_SOURCES)
    sourceNote: text("source_note"), // "Dilnoza R." — who recommended, which post
    holdUntil: ts("hold_until"), // while in the future, the lead's date counts toward the day's capacity
    lostAt: ts("lost_at"),
    lostReason: text("lost_reason"),
    convertedAt: ts("converted_at"), // inquiry → active
  },
  (t) => [
    index("orders_studio_date_idx").on(t.studioId, t.eventDate),
    index("orders_studio_status_idx").on(t.studioId, t.status),
    check("orders_total_nonneg", sql`${t.total} >= 0`),
    check("orders_guests_pos", sql`${t.guests} is null or ${t.guests} > 0`),
    check("orders_deposit_nonneg", sql`${t.deposit} is null or ${t.deposit} >= 0`),
  ],
);

/* Smeta lines. While an order has items, orders.total is their sum (kept in the same transaction). */
export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    detail: text("detail"), // "Oq va shaftoli", "25 ta stol" — shown under the title
    qty: integer("qty").notNull().default(1),
    unitPrice: bigint("unit_price", { mode: "number" }).notNull(),
    position: integer("position").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("order_items_order_idx").on(t.orderId, t.position),
    check("order_items_qty_range", sql`${t.qty} between 1 and 100000`),
    check("order_items_price_nonneg", sql`${t.unitPrice} >= 0`),
  ],
);

/* Public read-only links for people outside the studio: "offer" — the client's proposal page,
   "crew" — the day-of sheet for hired staff. The token is a 128-bit capability; it is stored as is
   (not hashed) so the team can copy the same link again — what it opens is already in this database. */
export const orderLinks = pgTable(
  "order_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // offer | crew
    token: text("token").notNull().unique(),
    lang: text("lang").notNull().default("uz"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    revokedAt: ts("revoked_at"),
    viewCount: integer("view_count").notNull().default(0),
    firstViewedAt: ts("first_viewed_at"),
    lastViewedAt: ts("last_viewed_at"),
    acceptedAt: ts("accepted_at"),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
  },
  (t) => [
    // one live link per order and kind
    uniqueIndex("order_links_live").on(t.orderId, t.kind).where(sql`revoked_at is null`),
    check("order_links_kind", sql`${t.kind} in ('offer', 'crew')`),
    check("order_links_lang", sql`${t.lang} in ('uz', 'ru')`),
  ],
);

/* Money rows are never physically deleted — soft delete keeps the audit honest */
export const orderPayments = pgTable(
  "order_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    amount: bigint("amount", { mode: "number" }).notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    method: paymentMethod("method").notNull().default("cash"),
    note: text("note"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    deletedAt: ts("deleted_at"),
    deletedBy: uuid("deleted_by").references(() => users.id),
  },
  (t) => [index("order_payments_order_idx").on(t.orderId), check("order_payments_amount_pos", sql`${t.amount} > 0`)],
);

/* Append-only audit */
export const studioEvents = pgTable(
  "studio_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    entity: text("entity").notNull(), // order | payment | day | member | studio | invite
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(), // create | update | status | delete
    diff: jsonb("diff").$type<Record<string, unknown>>(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("studio_events_entity_idx").on(t.studioId, t.entity, t.entityId, t.createdAt)],
);

/* Desktop sign-in through the bot (fallback for the Login Widget, whose confirmation
   message Telegram does not always deliver). The browser holds `secret` in an httpOnly
   cookie; the public id travels as /start login_<id>. Approval binds a Telegram user;
   the browser's next poll consumes it once and gets a panel session. 5-minute life. */
export const panelLogins = pgTable(
  "panel_logins",
  {
    id: text("id").primaryKey(), // 16 random bytes, base64url — public (deep link)
    secretHash: text("secret_hash").notNull().unique(), // sha256 of the browser cookie
    code: text("code").notNull(), // 4 digits shown on both screens to compare
    startedBy: bigint("started_by", { mode: "number" }), // Telegram user who opened the link
    tgUser: jsonb("tg_user").$type<{ id: number; first_name: string; last_name?: string; username?: string }>(),
    approvedAt: ts("approved_at"),
    declinedAt: ts("declined_at"),
    consumedAt: ts("consumed_at"),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("panel_logins_expires_idx").on(t.expiresAt)],
);

/* Forward → buyurtma: a client chat forwarded to the bot, parsed into an order draft.
   Owned by the Telegram user (no studio yet — the panel picks it on save). Raw text is personal data:
   kept only to merge consecutive forwards, wiped on consume, row purged after expiry (PROJECT_CONTEXT §11.4). */
export const orderDrafts = pgTable(
  "order_drafts",
  {
    id: text("id").primaryKey(), // 12 random bytes, base64url — goes into the web_app URL
    tgUserId: bigint("tg_user_id", { mode: "number" }).notNull(),
    text: text("text"), // merged forwards, ≤ 4000 chars; null once consumed
    senderName: text("sender_name"), // forward_origin author — the client
    parsed: jsonb("parsed").$type<import("../../lib/studio/parseOrder").ParsedOrder>().notNull(),
    parts: integer("parts").notNull().default(1),
    botMessageId: integer("bot_message_id"), // the one bot message we keep editing as forwards arrive
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    consumedAt: ts("consumed_at"),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("order_drafts_user_idx").on(t.tgUserId, t.updatedAt), index("order_drafts_expires_idx").on(t.expiresAt)],
);

/* Xarajatlar (Figma 10 · Xarajatlar): money the studio spent — flowers, wages, transport, rent.
   order_id null = a general expense ("Umumiy"). Soft delete like payments: profit history stays honest. */
export const expenseCategory = pgEnum("expense_category", ["gullar", "ish_haqi", "transport", "ijara", "boshqa"]);
export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    amount: bigint("amount", { mode: "number" }).notNull(),
    category: expenseCategory("category").notNull(),
    title: text("title").notNull(), // "Nima uchun": Atirgul, 300 dona
    spentOn: date("spent_on", { mode: "string" }).notNull(),
    paidBy: uuid("paid_by").references(() => users.id, { onDelete: "set null" }), // "Kim toʻladi" — a studio member
    receiptFileId: uuid("receipt_file_id").references((): AnyPgColumn => files.id, { onDelete: "set null" }), // chek rasmi
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    deletedAt: ts("deleted_at"),
    deletedBy: uuid("deleted_by").references(() => users.id),
  },
  (t) => [
    index("expenses_studio_spent_idx").on(t.studioId, t.spentOn),
    index("expenses_order_idx").on(t.orderId),
    check("expenses_amount_pos", sql`${t.amount} > 0`),
  ],
);

/* Rekvizit (Figma 08 · Rekvizit): the studio's reusable decor stock — vases, arches, candlesticks, cloths.
   total = units owned; repair = units in repair (not usable). Stock is never a stored counter of "in the warehouse":
   it is total − repair − units still out on bookings, so it can't drift. */
export const props = pgTable(
  "props",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    code: text("code").notNull(), // VZ-12 — shown to humans, unique per studio among live items
    category: text("category").notNull(), // PROP_CATEGORIES slug
    total: integer("total").notNull(),
    repair: integer("repair").notNull().default(0),
    note: text("note"),
    photoFileId: uuid("photo_file_id").references((): AnyPgColumn => files.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    index("props_studio_idx").on(t.studioId),
    uniqueIndex("props_studio_code").on(t.studioId, t.code).where(sql`deleted_at is null`),
    check("props_counts", sql`${t.total} >= 0 and ${t.repair} >= 0 and ${t.repair} <= ${t.total}`),
  ],
);

/* A prop booked for an order. It leaves on the event day and is outstanding until accounted for:
   outstanding = qty − back − broken − lost ("Keyin qaytadi" simply leaves it outstanding). */
export const propBookings = pgTable(
  "prop_bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    propId: uuid("prop_id").notNull().references(() => props.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    qty: integer("qty").notNull(),
    back: integer("back").notNull().default(0), // returned to the warehouse
    broken: integer("broken").notNull().default(0), // returned broken → props.repair
    lost: integer("lost").notNull().default(0), // written off → props.total
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("prop_bookings_prop_order").on(t.propId, t.orderId),
    index("prop_bookings_order_idx").on(t.orderId),
    check("prop_bookings_counts", sql`${t.qty} > 0 and ${t.back} >= 0 and ${t.broken} >= 0 and ${t.lost} >= 0 and ${t.back} + ${t.broken} + ${t.lost} <= ${t.qty}`),
  ],
);

/* Jamoa jadvali (Figma 09 · Jamoa jadvali): the studio's field crew — florists, installers, drivers.
   Staff are a roster, not app users: they don't need to sign in (user_id links one when they are a member). */
export const staff = pgTable(
  "staff",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    role: text("role").notNull(), // Bosh dekorator · Florist · Montajchi · Haydovchi · Yordamchi (free text)
    phone: text("phone"),
    telegram: text("telegram"), // username without @
    /* Bot link (Jamoa jadvali 2-bosqich): the owner shares t.me/<bot>?start=staff_<token>; opening it
       binds this crew member's Telegram account, so tasks and reminders reach them in the bot. */
    telegramId: bigint("telegram_id", { mode: "number" }),
    linkedAt: ts("linked_at"),
    linkTokenHash: text("link_token_hash").unique(), // sha256; raw token only in the link
    linkExpiresAt: ts("link_expires_at"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [index("staff_studio_idx").on(t.studioId)],
);

/* A job on a day: Montaj 10:00 · Oqsaroy. ends_at earlier than starts_at = ends the next day (demontaj 23:00–01:00). */
export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // TASK_KINDS slug
    day: date("day", { mode: "string" }).notNull(),
    startsAt: text("starts_at").notNull(), // HH:MM, Tashkent
    endsAt: text("ends_at"),
    place: text("place"),
    note: text("note"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [index("tasks_studio_day_idx").on(t.studioId, t.day), index("tasks_order_idx").on(t.orderId)],
);

export const taskStaff = pgTable(
  "task_staff",
  {
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    /* Telegram round-trip: sent → Tasdiqladi / Bora olmayman → Bajarildi. A changed time resets it. */
    notifiedAt: ts("notified_at"),
    confirmedAt: ts("confirmed_at"),
    declinedAt: ts("declined_at"),
    doneAt: ts("done_at"),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.staffId] }), index("task_staff_staff_idx").on(t.staffId)],
);

/* ───────────────────────────────────────────────
   Subscription (manual billing). An admin records a payment; it covers [period_from, period_to].
   The studio is covered until max(trial_ends_at, max(period_to) of live payments) — derived,
   never stored, so voiding a payment can't leave a stale date behind.
   ─────────────────────────────────────────────── */
export const subscriptionMethod = pgEnum("subscription_method", ["cash", "card", "transfer", "payme", "click"]);

export const subscriptionPayments = pgTable(
  "subscription_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    amount: bigint("amount", { mode: "number" }).notNull(),
    periodFrom: date("period_from", { mode: "string" }).notNull(),
    periodTo: date("period_to", { mode: "string" }).notNull(),
    method: subscriptionMethod("method").notNull().default("transfer"),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    note: text("note"),
    createdAt: ts("created_at").notNull().defaultNow(),
    voidedAt: ts("voided_at"),
  },
  (t) => [
    index("subscription_payments_studio_idx").on(t.studioId, t.periodTo),
    check("subscription_payments_amount_nonneg", sql`${t.amount} >= 0`),
    check("subscription_payments_period", sql`${t.periodTo} >= ${t.periodFrom}`),
  ],
);

/* ───────────────────────────────────────────────
   Uploaded images (studio logo, expense receipt, prop photo). Bytes live in Postgres on purpose:
   one place to back up and to move when the database moves to Uzbekistan. Images are resized
   in the browser first (logo 512 PNG, photos ≤1600 JPEG), so rows stay ~50–300 KB.
   A file nobody references for a day is purged by the daily cron (replaced logos, abandoned forms).
   ─────────────────────────────────────────────── */
export const fileKind = pgEnum("file_kind", ["logo", "receipt", "prop"]);

export const files = pgTable(
  "files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    kind: fileKind("kind").notNull(),
    mime: text("mime").notNull(), // image/png | image/jpeg | image/webp — checked against magic bytes
    size: integer("size").notNull(),
    width: integer("width"),
    height: integer("height"),
    data: bytea("data").notNull(),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("files_studio_idx").on(t.studioId, t.createdAt), check("files_size", sql`${t.size} > 0 and ${t.size} <= 2097152`)],
);

/* Rekvizit · yetishmovchilik (Figma 495:10209): how a shortage on a day was solved.
   swap moves bookings to another item (no row needed); rent and agreed cover `qty` units on `day`,
   so the shortage shows as solved while covered ≥ missing (more bookings later reopen it). */
export const propFixKind = pgEnum("prop_fix_kind", ["rent", "agreed"]);
export const propFixes = pgTable(
  "prop_fixes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id").notNull().references(() => studios.id, { onDelete: "cascade" }),
    propId: uuid("prop_id").notNull().references(() => props.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    kind: propFixKind("kind").notNull(),
    qty: integer("qty").notNull(),
    expenseId: uuid("expense_id").references(() => expenses.id, { onDelete: "set null" }), // rent → the Ijara expense
    note: text("note"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [index("prop_fixes_prop_day_idx").on(t.propId, t.day), check("prop_fixes_qty", sql`${t.qty} > 0`)],
);
