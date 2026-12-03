import "server-only";
import { randomInt } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { addDays, isISODate, todayISO } from "@/lib/dates";
import { STUDIO_EVENTS } from "@/lib/studio/calendar";
import { canTransition, ORDER_VIEWS, type OrderStatus, type OrderView } from "@/lib/studio/orders";
import { db, schema } from "../db";
import { HttpError } from "../http";
import { phoneSchema } from "../phone";
import { botToken } from "../telegram/config";
import { audit, type StudioCtx } from "./auth";
import { closeDraftCard, consumeDraft } from "./drafts";
import { UUID_RE } from "@/server/ids";
import { SITE_URL } from "@/config/site";
import { crewPath, offerPath } from "@/lib/studio/offer";
import type { DocLang } from "@/lib/studio/clientDocs";
import { MAX_HOLD_DAYS, SOURCE_SLUGS } from "@/lib/studio/leads";

/* Floreal — orders & payments (Tech §2, §5).
   Money is integer soʻm. Balance is always computed from live payments; payments are never physically deleted. */

const MAX_SUM = 100_000_000_000; // 100 mlrd soʻm — guards typos, fits bigint comfortably
const money = (label: string) =>
  z
    .number({ error: `${label}ni kiriting` })
    .int(`${label} butun son boʻlsin`)
    .min(0, `${label} manfiy boʻlmaydi`)
    .max(MAX_SUM, `${label} juda katta`);
const isoDate = z.string().refine(isISODate, "Sana notoʻgʻri");
const EVENT_SLUGS = STUDIO_EVENTS.map((e) => e.slug) as [string, ...string[]];
const METHODS = ["cash", "card", "transfer"] as const;

const orderFields = {
  clientName: z.string().trim().min(2, "Ismni kiriting").max(80, "Koʻpi bilan 80 ta belgi"),
  clientPhone: phoneSchema,
  eventDate: isoDate,
  eventType: z.enum(EVENT_SLUGS, { error: "Tadbir turini tanlang" }),
  venue: z.string().trim().max(120, "Koʻpi bilan 120 ta belgi").optional().transform((v) => v || null),
  guests: z.number().int().min(1, "Kamida 1").max(5000, "Juda koʻp").nullable().optional(),
  total: money("Summa"),
  notes: z.string().trim().max(500, "Koʻpi bilan 500 ta belgi").optional().transform((v) => v || null),
  /* avans the studio asks for in the client offer; null = not set */
  deposit: money("Avans").nullable().optional(),
  /* where the client came from (leads mostly): Telegram, Instagram, Tavsiya… + "Dilnoza R." */
  source: z.enum(SOURCE_SLUGS, { error: "Manbani tanlang" }).nullish(),
  sourceNote: z.string().trim().max(80, "Koʻpi bilan 80 ta belgi").nullish().transform((v) => v || null),
};

export const createSchema = z
  .object({
    ...orderFields,
    advance: z
      .object({ amount: money("Avans").min(1, "Avans 0 dan katta boʻlsin"), method: z.enum(METHODS).default("cash") })
      .optional(),
    draftId: z.string().regex(/^[A-Za-z0-9_-]{16}$/).optional(), // Forward → buyurtma
    /* a lead (Soʻrov) instead of an order: no money yet, may hold the date */
    inquiry: z.object({ holdDays: z.number().int().min(0).max(MAX_HOLD_DAYS).default(0) }).optional(),
  })
  .refine((o) => !(o.inquiry && o.advance), { message: "Soʻrovda avans boʻlmaydi — avans olinganda buyurtmaga aylantiring", path: ["advance", "amount"] })
  .refine((o) => !o.advance || o.advance.amount <= o.total, { message: "Avans summadan oshmasin", path: ["advance", "amount"] })
  .refine((o) => o.deposit == null || o.deposit <= o.total, { message: "Avans summadan oshmasin", path: ["deposit"] })
  .refine((o) => dateInWindow(o.eventDate), { message: "Sana 2 yil oraligʻida boʻlsin", path: ["eventDate"] });

export const patchSchema = z
  .object(orderFields)
  .partial()
  .refine((o) => !o.eventDate || dateInWindow(o.eventDate), { message: "Sana 2 yil oraligʻida boʻlsin", path: ["eventDate"] });

export const paymentSchema = z.object({
  amount: money("Summa").min(1, "Summa 0 dan katta boʻlsin"),
  method: z.enum(METHODS, { error: "Usulni tanlang" }),
  paidOn: isoDate.optional(),
  note: z.string().trim().max(140).optional().transform((v) => v || null),
});

export const statusSchema = z.object({ to: z.enum(["active", "done", "cancelled"]) });
export const holdSchema = z.object({ days: z.number().int().min(0).max(MAX_HOLD_DAYS) });
export const lostSchema = z.object({ reason: z.string().trim().max(120, "Koʻpi bilan 120 ta belgi").nullish().transform((v) => v || null) });
export const convertSchema = z.object({
  amount: money("Avans").default(0),
  method: z.enum(METHODS).default("cash"),
  paidOn: isoDate.optional(),
});

/* Old orders can be entered during setup (2 years back); bookings go up to 2 years ahead */
function dateInWindow(iso: string) {
  const t = todayISO();
  return iso >= addDays(t, -730) && iso <= addDays(t, 730);
}

const notFound = () => new HttpError(404, "not_found", "Buyurtma topilmadi");

/* ── list ── */
export const PAGE_SIZES = [10, 20, 50] as const;
export const listQuery = z.object({
  view: z.enum(ORDER_VIEWS).default("upcoming"),
  q: z.string().trim().max(60).optional(),
  sort: z.enum(["date", "total", "balance"]).default("date"),
  dir: z.enum(["asc", "desc"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  /* Figma TablePagination "Sahifada": 10 · 20 · 50 */
  per: z.coerce.number().int().refine((n) => PAGE_SIZES.includes(n as (typeof PAGE_SIZES)[number])).default(10),
  /* Figma Toolbar month button: one calendar month, YYYY-MM */
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
});

type Row = {
  id: string; code: string; event_date: string; client_name: string; client_phone: string; venue: string | null;
  event_type: string; total: string; paid: string; status: OrderStatus;
  created_at: string; hold_until: string | null; source: string | null; lost_reason: string | null; n_items: string;
  offer_at: string | null; viewed_at: string | null; accepted_at: string | null;
};

export async function listOrders(ctx: StudioCtx, input: z.infer<typeof listQuery>) {
  const today = todayISO();
  const studioId = ctx.studio.id;
  const balance = sql`(o.total - coalesce(p.paid, 0))`;
  const viewWhere: Record<OrderView, ReturnType<typeof sql>> = {
    inquiries: sql`o.status = 'inquiry' and o.lost_at is null`,
    lost: sql`o.status = 'inquiry' and o.lost_at is not null`,
    upcoming: sql`o.status = 'active' and o.event_date >= ${today}`,
    debt: sql`o.status in ('active', 'done') and ${balance} > 0`,
    past: sql`o.status in ('active', 'done') and (o.event_date < ${today} or o.status = 'done')`,
    cancelled: sql`o.status = 'cancelled'`,
  };
  const defaultDir: Record<OrderView, "asc" | "desc"> = { inquiries: "asc", upcoming: "asc", debt: "asc", past: "desc", cancelled: "desc", lost: "desc" };
  const dir = input.dir ?? (input.sort === "date" ? defaultDir[input.view] : "desc");
  const sortCol = { date: sql`o.event_date`, total: sql`o.total`, balance }[input.sort];
  const order = dir === "asc" ? sql`${sortCol} asc, o.created_at asc` : sql`${sortCol} desc, o.created_at desc`;

  // search: name / venue / code by substring, phone by digits
  const q = input.q?.trim();
  const digits = q?.replace(/\D/g, "") ?? "";
  const like = q ? `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
  const search = like
    ? sql`and (o.client_name ilike ${like} or o.venue ilike ${like} or o.code ilike ${like}${digits.length >= 3 ? sql` or o.client_phone like ${`%${digits}%`}` : sql``})`
    : sql``;

  const from = sql`
    from orders o
    left join (select order_id, sum(amount) as paid from order_payments where deleted_at is null group by order_id) p on p.order_id = o.id
    left join order_links ol on ol.order_id = o.id and ol.kind = 'offer' and ol.revoked_at is null
    where o.studio_id = ${studioId}`;
  const inMonth = input.month ? sql`and to_char(o.event_date, 'YYYY-MM') = ${input.month}` : sql``;
  const base = sql`${from} ${inMonth}`;
  const per = input.per;

  const [{ rows }, { rows: counts }, { rows: months }] = await Promise.all([
    db.execute<Row & { total_count: string }>(sql`
      select o.id, o.code, o.event_date::text, o.client_name, o.client_phone, o.venue, o.event_type, o.total,
             coalesce(p.paid, 0) as paid, o.status, count(*) over () as total_count,
             o.created_at, o.hold_until, o.source, o.lost_reason, ol.created_at as offer_at, ol.last_viewed_at as viewed_at, ol.accepted_at,
             (select count(*) from order_items i where i.order_id = o.id) as n_items
      ${base} and ${viewWhere[input.view]} ${search}
      order by ${order}
      limit ${per} offset ${(input.page - 1) * per}`),
    db.execute<Record<OrderView | "active" | "holds", string>>(sql`
      select count(*) filter (where ${viewWhere.inquiries}) as inquiries,
             count(*) filter (where ${viewWhere.lost}) as lost,
             count(*) filter (where ${viewWhere.inquiries} and o.hold_until > now()) as holds,
             count(*) filter (where ${viewWhere.upcoming}) as upcoming,
             count(*) filter (where ${viewWhere.debt}) as debt,
             count(*) filter (where ${viewWhere.past}) as past,
             count(*) filter (where ${viewWhere.cancelled}) as cancelled,
             count(*) filter (where o.status = 'active') as active
      ${base}`),
    // months that hold orders in this view (search applied, month filter not) — the month menu
    db.execute<{ ym: string; n: string }>(sql`
      select to_char(o.event_date, 'YYYY-MM') as ym, count(*) as n
      ${from} and ${viewWhere[input.view]} ${search}
      group by 1 order by 1 desc limit 36`),
  ]);

  const c = counts[0];
  return {
    view: input.view,
    page: input.page,
    pageSize: per,
    month: input.month ?? null,
    months: months.map((m) => ({ ym: m.ym, count: Number(m.n) })),
    total: rows.length ? Number(rows[0].total_count) : 0,
    counts: { inquiries: +c.inquiries, lost: +c.lost, holds: +c.holds, upcoming: +c.upcoming, debt: +c.debt, past: +c.past, cancelled: +c.cancelled, active: +c.active },
    today,
    items: rows.map((r) => {
      const total = Number(r.total);
      const paid = Number(r.paid);
      const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);
      const lead =
        r.status === "inquiry"
          ? {
              createdAt: new Date(r.created_at).toISOString(), offerAt: iso(r.offer_at), viewedAt: iso(r.viewed_at), acceptedAt: iso(r.accepted_at),
              holdUntil: iso(r.hold_until), source: r.source, lostReason: r.lost_reason, items: Number(r.n_items),
            }
          : null;
      return { id: r.id, code: r.code, date: r.event_date, client: r.client_name, phone: r.client_phone, venue: r.venue, eventType: r.event_type, total, paid, balance: total - paid, status: r.status, lead };
    }),
  };
}

/* Nav badge: how many orders still owe money (Figma Sidebar "Buyurtmalar · 9") */
export async function orderCounts(ctx: StudioCtx) {
  const { rows } = await db.execute<{ debt: string; active: string }>(sql`
    select count(*) filter (where o.status in ('active', 'done') and o.total - coalesce(p.paid, 0) > 0) as debt,
           count(*) filter (where o.status = 'active') as active
    from orders o
    left join (select order_id, sum(amount) as paid from order_payments where deleted_at is null group by order_id) p on p.order_id = o.id
    where o.studio_id = ${ctx.studio.id}`);
  return { debt: Number(rows[0].debt), active: Number(rows[0].active) };
}

/* What fills a day: orders that happen (active, done) and leads whose hold is still running */
export const TAKES_DAY = sql`(status in ('active', 'done') or (status = 'inquiry' and lost_at is null and hold_until > now()))`;
const holdUntil = (days: number) => (days > 0 ? new Date(Date.now() + days * 86_400_000) : null);

/* ── create ── */
async function dayWarnings(studioId: string, capacity: number, date: string, excludeOrder?: string) {
  const { rows } = await db.execute<{ load: string; blocked: boolean | null }>(sql`
    select (select count(*) from orders where studio_id = ${studioId} and event_date = ${date} and ${TAKES_DAY}
              ${excludeOrder ? sql`and id <> ${excludeOrder}` : sql``}) as load,
           (select blocked from studio_days where studio_id = ${studioId} and day = ${date}) as blocked`);
  const w: string[] = [];
  if (rows[0].blocked) w.push("day_blocked");
  if (Number(rows[0].load) + 1 > capacity) w.push("capacity_exceeded");
  return w;
}

const newCode = () => `DS-${randomInt(100_000, 1_000_000)}`;

export async function createOrder(ctx: StudioCtx, input: z.infer<typeof createSchema>) {
  const studioId = ctx.studio.id;
  // capacity is a warning, never a block (Tech §2): the studio decides. A lead without a hold takes no place.
  const warnings = input.inquiry && !input.inquiry.holdDays ? [] : await dayWarnings(studioId, ctx.studio.dailyCapacity, input.eventDate);
  const { advance, draftId, inquiry, ...fields } = input;
  const lead = inquiry ? { status: "inquiry" as const, holdUntil: holdUntil(inquiry.holdDays) } : {};
  let card: Awaited<ReturnType<typeof consumeDraft>> = null;

  for (let attempt = 0; ; attempt++) {
    try {
      const order = await db.transaction(async (tx) => {
        const [o] = await tx
          .insert(schema.orders)
          .values({ ...fields, ...lead, source: fields.source ?? (draftId ? "telegram" : null), guests: fields.guests ?? null, studioId, code: newCode(), createdBy: ctx.user.id })
          .returning({ id: schema.orders.id, code: schema.orders.code });
        if (advance) {
          await tx.insert(schema.orderPayments).values({ orderId: o.id, amount: advance.amount, method: advance.method, paidOn: todayISO(), note: "Avans", createdBy: ctx.user.id });
        }
        if (draftId) card = await consumeDraft(tx, ctx.user, draftId, o.id);
        await audit(tx, {
          studioId,
          actorId: ctx.user.id,
          entity: "order",
          entityId: o.id,
          action: "create",
          diff: { ...fields, advance: advance ?? null, ...(card ? { source: "telegram" } : {}), ...(inquiry ? { inquiry: { holdDays: inquiry.holdDays } } : {}) },
        });
        return o;
      });
      await closeDraftCard(botToken(), card);
      return { order: await getOrder(ctx, order.id), warnings };
    } catch (e) {
      // DS-###### collided with an existing code — retry with a fresh one
      if (attempt < 3 && (e as { cause?: { code?: string }; code?: string }).cause?.code === "23505") continue;
      throw e;
    }
  }
}

/* ── read one ── */
export async function getOrder(ctx: StudioCtx, id: string) {
  if (!UUID_RE.test(id)) throw notFound();
  const [o] = await db
    .select()
    .from(schema.orders)
    .where(and(eq(schema.orders.id, id), eq(schema.orders.studioId, ctx.studio.id)));
  if (!o) throw notFound();
  const payments = await db
    .select({
      id: schema.orderPayments.id,
      amount: schema.orderPayments.amount,
      method: schema.orderPayments.method,
      paidOn: schema.orderPayments.paidOn,
      note: schema.orderPayments.note,
      createdAt: schema.orderPayments.createdAt,
      by: schema.users.name,
    })
    .from(schema.orderPayments)
    .leftJoin(schema.users, eq(schema.users.id, schema.orderPayments.createdBy))
    .where(and(eq(schema.orderPayments.orderId, id), isNull(schema.orderPayments.deletedAt)))
    .orderBy(asc(schema.orderPayments.paidOn), asc(schema.orderPayments.createdAt));
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  const [items, offer, reminder] = await Promise.all([
    db
      .select({ id: schema.orderItems.id, title: schema.orderItems.title, detail: schema.orderItems.detail, qty: schema.orderItems.qty, unitPrice: schema.orderItems.unitPrice })
      .from(schema.orderItems)
      .where(eq(schema.orderItems.orderId, id))
      .orderBy(asc(schema.orderItems.position), asc(schema.orderItems.createdAt)),
    liveLink(id, "offer"),
    lastReminder(ctx, id),
  ]);
  const crew = await liveLink(id, "crew");
  let lead = null;
  if (o.status === "inquiry") {
    const { rows } = await db.execute<{ load: string }>(sql`
      select count(*) as load from orders where studio_id = ${ctx.studio.id} and event_date = ${o.eventDate} and id <> ${id} and ${TAKES_DAY}`);
    lead = {
      holdUntil: o.holdUntil?.toISOString() ?? null, lostAt: o.lostAt?.toISOString() ?? null, lostReason: o.lostReason,
      freeSlots: Math.max(0, ctx.studio.dailyCapacity - Number(rows[0].load) - 1),
    };
  }
  return {
    id: o.id, code: o.code, date: o.eventDate, eventType: o.eventType, venue: o.venue, guests: o.guests,
    client: o.clientName, phone: o.clientPhone, total: o.total, deposit: o.deposit, notes: o.notes, status: o.status,
    source: o.source, sourceNote: o.sourceNote,
    createdAt: o.createdAt, paid, balance: o.total - paid,
    payments: payments.map((p) => ({ ...p, by: p.by ?? null })),
    items,
    offer: offer && {
      url: `${SITE_URL}${offerPath(offer.lang as DocLang, offer.token)}`,
      lang: offer.lang as DocLang,
      createdAt: offer.createdAt.toISOString(),
      views: offer.viewCount,
      firstViewedAt: offer.firstViewedAt?.toISOString() ?? null,
      lastViewedAt: offer.lastViewedAt?.toISOString() ?? null,
      acceptedAt: offer.acceptedAt?.toISOString() ?? null,
    },
    lead,
    convertedAt: o.convertedAt?.toISOString() ?? null,
    crew: crew && { url: `${SITE_URL}${crewPath(crew.token)}`, doneAt: (crew.meta?.doneAt as string | undefined) ?? null },
    lastReminder: reminder,
  };
}

/* The live (not revoked) public link of a kind for an order */
export async function liveLink(orderId: string, kind: "offer" | "crew") {
  const [l] = await db
    .select()
    .from(schema.orderLinks)
    .where(and(eq(schema.orderLinks.orderId, orderId), eq(schema.orderLinks.kind, kind), isNull(schema.orderLinks.revokedAt)));
  return l ?? null;
}

/* Latest balance reminder (studio_events action "remind") — shown under the balance card */
export async function lastReminder(ctx: StudioCtx, orderId: string): Promise<{ at: string; channel: string; by: string | null } | null> {
  const [row] = await db
    .select({ at: schema.studioEvents.createdAt, diff: schema.studioEvents.diff, by: schema.users.name })
    .from(schema.studioEvents)
    .leftJoin(schema.users, eq(schema.users.id, schema.studioEvents.actorId))
    .where(
      and(
        eq(schema.studioEvents.studioId, ctx.studio.id),
        eq(schema.studioEvents.entity, "order"),
        eq(schema.studioEvents.entityId, orderId),
        eq(schema.studioEvents.action, "remind"),
      ),
    )
    .orderBy(desc(schema.studioEvents.createdAt))
    .limit(1);
  return row ? { at: row.at.toISOString(), channel: String(row.diff?.channel ?? ""), by: row.by ?? null } : null;
}

/* ── edit ── */
export async function patchOrder(ctx: StudioCtx, id: string, input: z.infer<typeof patchSchema>) {
  const before = await getOrder(ctx, id);
  const map = { clientName: "client", clientPhone: "phone", eventDate: "date", eventType: "eventType", venue: "venue", guests: "guests", total: "total", deposit: "deposit", notes: "notes", source: "source", sourceNote: "sourceNote" } as const;
  const changed: Record<string, [unknown, unknown]> = {};
  for (const [k, v] of Object.entries(input) as [keyof typeof map, unknown][]) {
    if (v === undefined) continue;
    const old = before[map[k]];
    if ((old ?? null) !== (v ?? null)) changed[k] = [old ?? null, v ?? null];
  }
  if (!Object.keys(changed).length) return { order: before, warnings: [] as string[] };
  // while the smeta has lines, the sum is theirs — editing it by hand would make the two disagree
  if (changed.total && before.items.length)
    throw new HttpError(422, "validation", "Summa smeta qatorlaridan hisoblanadi", { fields: { total: "Summa smetadan hisoblanadi — qatorlarni oʻzgartiring" } });
  const total = (input.total ?? before.total) as number;
  const deposit = input.deposit !== undefined ? input.deposit : before.deposit;
  if (deposit != null && deposit > total && (changed.deposit || changed.total))
    throw new HttpError(422, "validation", "Avans summadan oshmasin", { fields: { deposit: "Avans summadan oshmasin" } });

  const takesDay = before.status === "active" || (before.status === "inquiry" && !before.lead?.lostAt && !!before.lead?.holdUntil && before.lead.holdUntil > new Date().toISOString());
  const warnings = changed.eventDate && takesDay ? await dayWarnings(ctx.studio.id, ctx.studio.dailyCapacity, input.eventDate!, id) : [];
  await db.transaction(async (tx) => {
    await tx
      .update(schema.orders)
      .set({ ...Object.fromEntries(Object.keys(changed).map((k) => [k, input[k as keyof typeof input] ?? null])), updatedAt: new Date() })
      .where(and(eq(schema.orders.id, id), eq(schema.orders.studioId, ctx.studio.id)));
    await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "order", entityId: id, action: "update", diff: changed });
  });
  const order = await getOrder(ctx, id);
  if (order.balance < 0) warnings.push("overpaid");
  return { order, warnings };
}

/* ── status ── */
export async function setStatus(ctx: StudioCtx, id: string, to: OrderStatus) {
  const before = await getOrder(ctx, id);
  if (before.status === to) return { order: before, warnings: [] as string[] };
  if (!canTransition(before.status, to)) throw new HttpError(409, "invalid_transition", "Bu holatga oʻtkazib boʻlmaydi");
  const warnings = to === "active" ? await dayWarnings(ctx.studio.id, ctx.studio.dailyCapacity, before.date, id) : [];
  await db.transaction(async (tx) => {
    await tx
      .update(schema.orders)
      .set({ status: to, updatedAt: new Date(), cancelledAt: to === "cancelled" ? new Date() : null })
      .where(and(eq(schema.orders.id, id), eq(schema.orders.studioId, ctx.studio.id)));
    await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "order", entityId: id, action: "status", diff: { from: before.status, to } });
  });
  return { order: await getOrder(ctx, id), warnings };
}

/* ── payments ── */
export async function addPayment(ctx: StudioCtx, orderId: string, input: z.infer<typeof paymentSchema>) {
  const order = await getOrder(ctx, orderId);
  if (order.status === "cancelled") throw new HttpError(409, "order_cancelled", "Bekor qilingan buyurtmaga toʻlov qoʻshib boʻlmaydi");
  if (order.status === "inquiry") throw new HttpError(409, "inquiry", "Soʻrovga toʻlov qoʻshilmaydi — «Avans olindi → buyurtma» bilan aylantiring");
  const paidOn = input.paidOn ?? todayISO();
  if (paidOn > todayISO()) throw new HttpError(422, "validation", "Toʻlov sanasi kelajakda boʻlmaydi", { fields: { paidOn: "Bugun yoki oldingi kun" } });
  await db.transaction(async (tx) => {
    const [p] = await tx
      .insert(schema.orderPayments)
      .values({ orderId, amount: input.amount, method: input.method, paidOn, note: input.note, createdBy: ctx.user.id })
      .returning({ id: schema.orderPayments.id });
    await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "payment", entityId: p.id, action: "create", diff: { orderId, amount: input.amount, method: input.method, paidOn } });
  });
  const after = await getOrder(ctx, orderId);
  return { order: after, warnings: after.balance < 0 ? ["overpaid"] : [] };
}

async function deletePayment(ctx: StudioCtx, paymentId: string) {
  if (!UUID_RE.test(paymentId)) throw new HttpError(404, "not_found", "Toʻlov topilmadi");
  const [p] = await db
    .select({ id: schema.orderPayments.id, orderId: schema.orderPayments.orderId, amount: schema.orderPayments.amount, method: schema.orderPayments.method })
    .from(schema.orderPayments)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderPayments.orderId))
    .where(and(eq(schema.orderPayments.id, paymentId), eq(schema.orders.studioId, ctx.studio.id), isNull(schema.orderPayments.deletedAt)));
  if (!p) throw new HttpError(404, "not_found", "Toʻlov topilmadi");
  await db.transaction(async (tx) => {
    await tx.update(schema.orderPayments).set({ deletedAt: new Date(), deletedBy: ctx.user.id }).where(eq(schema.orderPayments.id, paymentId));
    await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "payment", entityId: paymentId, action: "delete", diff: { orderId: p.orderId, amount: p.amount, method: p.method } });
  });
  return { order: await getOrder(ctx, p.orderId) };
}

/* Soft delete. Owner always (Tech §3); a manager only their own payment within 10 minutes — the toast "Bekor qilish" */
export async function removePayment(ctx: StudioCtx, paymentId: string) {
  if (!UUID_RE.test(paymentId)) throw new HttpError(404, "not_found", "Toʻlov topilmadi");
  const [p] = await db
    .select({ createdBy: schema.orderPayments.createdBy, createdAt: schema.orderPayments.createdAt })
    .from(schema.orderPayments)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderPayments.orderId))
    .where(and(eq(schema.orderPayments.id, paymentId), eq(schema.orders.studioId, ctx.studio.id), isNull(schema.orderPayments.deletedAt)));
  if (!p) throw new HttpError(404, "not_found", "Toʻlov topilmadi");
  const fresh = Date.now() - p.createdAt.getTime() < 10 * 60_000;
  if (ctx.role !== "owner" && !(p.createdBy === ctx.user.id && fresh)) throw new HttpError(403, "forbidden", "Toʻlovni faqat studiya egasi oʻchira oladi");
  return deletePayment(ctx, paymentId);
}

/* ── history ── */
export async function orderEvents(ctx: StudioCtx, orderId: string) {
  await getOrder(ctx, orderId); // tenancy check
  const { rows } = await db.execute<{ id: string; entity: string; action: string; diff: Record<string, unknown> | null; created_at: string; actor: string | null }>(sql`
    select e.id, e.entity, e.action, e.diff, e.created_at, u.name as actor
    from studio_events e left join users u on u.id = e.actor_id
    where e.studio_id = ${ctx.studio.id}
      and ((e.entity = 'order' and e.entity_id = ${orderId}) or (e.entity = 'payment' and e.diff->>'orderId' = ${orderId}))
    order by e.created_at desc
    limit 100`);
  return { events: rows.map((r) => ({ id: r.id, entity: r.entity, action: r.action, diff: r.diff, at: r.created_at, actor: r.actor })) };
}


/* ── Soʻrovlar: hold · lost · reopen · convert ── */
async function openLead(ctx: StudioCtx, id: string) {
  const o = await getOrder(ctx, id);
  if (o.status !== "inquiry") throw new HttpError(409, "not_inquiry", "Bu soʻrov emas");
  return o;
}

/* days 0 = release the date; otherwise hold it from now (extending replaces the old end) */
export async function holdLead(ctx: StudioCtx, id: string, days: number) {
  const o = await openLead(ctx, id);
  if (o.lead?.lostAt) throw new HttpError(409, "lead_lost", "Yoʻqotilgan soʻrov uchun sanani ushlab boʻlmaydi");
  const until = holdUntil(days);
  const warnings = until ? await dayWarnings(ctx.studio.id, ctx.studio.dailyCapacity, o.date, id) : [];
  await db.transaction(async (tx) => {
    await tx.update(schema.orders).set({ holdUntil: until, updatedAt: new Date() }).where(and(eq(schema.orders.id, id), eq(schema.orders.studioId, ctx.studio.id)));
    await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "order", entityId: id, action: "hold", diff: { days, until: until?.toISOString() ?? null } });
  });
  return { order: await getOrder(ctx, id), warnings };
}

export async function loseLead(ctx: StudioCtx, id: string, reason: string | null) {
  const o = await openLead(ctx, id);
  if (o.lead?.lostAt) return { order: o };
  await db.transaction(async (tx) => {
    await tx.update(schema.orders).set({ lostAt: new Date(), lostReason: reason, holdUntil: null, updatedAt: new Date() }).where(and(eq(schema.orders.id, id), eq(schema.orders.studioId, ctx.studio.id)));
    // the client's offer link stops working with it
    await tx.update(schema.orderLinks).set({ revokedAt: new Date() }).where(and(eq(schema.orderLinks.orderId, id), isNull(schema.orderLinks.revokedAt)));
    await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "order", entityId: id, action: "lost", diff: { reason } });
  });
  return { order: await getOrder(ctx, id) };
}

export async function reopenLead(ctx: StudioCtx, id: string) {
  const o = await openLead(ctx, id);
  if (!o.lead?.lostAt) return { order: o };
  await db.transaction(async (tx) => {
    await tx.update(schema.orders).set({ lostAt: null, lostReason: null, updatedAt: new Date() }).where(and(eq(schema.orders.id, id), eq(schema.orders.studioId, ctx.studio.id)));
    await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "order", entityId: id, action: "reopen" });
  });
  return { order: await getOrder(ctx, id) };
}

/* "Avans olindi → buyurtma": the lead becomes an active order; the avans (if any) is its first payment */
export async function convertLead(ctx: StudioCtx, id: string, input: z.infer<typeof convertSchema>) {
  const paidOn = input.paidOn ?? todayISO();
  if (paidOn > todayISO()) throw new HttpError(422, "validation", "Toʻlov sanasi kelajakda boʻlmaydi", { fields: { paidOn: "Bugun yoki oldingi kun" } });
  const before = await openLead(ctx, id);
  if (before.lead?.lostAt) throw new HttpError(409, "lead_lost", "Avval soʻrovni qayta oching");
  if (input.amount > before.total && before.total > 0) throw new HttpError(422, "validation", "Avans summadan oshmasin", { fields: { amount: "Avans summadan oshmasin" } });
  const warnings = await dayWarnings(ctx.studio.id, ctx.studio.dailyCapacity, before.date, id);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.orders)
      .set({ status: "active", convertedAt: new Date(), holdUntil: null, updatedAt: new Date() })
      .where(and(eq(schema.orders.id, id), eq(schema.orders.studioId, ctx.studio.id), eq(schema.orders.status, "inquiry"), isNull(schema.orders.lostAt)))
      .returning({ id: schema.orders.id });
    if (!row) throw new HttpError(409, "not_inquiry", "Soʻrov allaqachon buyurtmaga aylangan");
    if (input.amount > 0) {
      const [p] = await tx.insert(schema.orderPayments).values({ orderId: id, amount: input.amount, method: input.method, paidOn, note: "Avans", createdBy: ctx.user.id }).returning({ id: schema.orderPayments.id });
      await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "payment", entityId: p.id, action: "create", diff: { orderId: id, amount: input.amount, method: input.method, paidOn } });
    }
    await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "order", entityId: id, action: "status", diff: { from: "inquiry", to: "active" } });
  });
  return { order: await getOrder(ctx, id), warnings };
}
