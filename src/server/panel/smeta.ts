import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db";
import { HttpError } from "../http";
import { UUID_RE } from "../ids";
import { audit, type StudioCtx } from "./auth";
import { getOrder, liveLink } from "./orders";

/* Smeta lines + the client offer link (v1.1 · 11 "Smeta → taklif").
   While an order has lines, orders.total = Σ qty × unit_price, recomputed in the same transaction
   under a row lock on the order, so two people editing the smeta at once can't leave a stale sum.
   Deleting the last line leaves the total as it was — the order goes back to a hand-entered sum. */

export const MAX_ITEMS = 60;
const MAX_PRICE = 100_000_000_000;
const text = (max: number) => z.string().trim().max(max, `Koʻpi bilan ${max} ta belgi`);

export const itemSchema = z.object({
  title: text(80).min(1, "Nomini kiriting"),
  detail: text(80).nullish().transform((v) => v || null),
  qty: z.number({ error: "Sonini kiriting" }).int("Butun son").min(1, "Kamida 1").max(100_000, "Juda koʻp"),
  unitPrice: z.number({ error: "Narxni kiriting" }).int("Butun son").min(0, "Manfiy boʻlmaydi").max(MAX_PRICE, "Juda katta"),
});
export const itemPatchSchema = itemSchema.partial();
export const offerSchema = z.object({ lang: z.enum(["uz", "ru"]).default("uz") });

const itemNotFound = () => new HttpError(404, "not_found", "Qator topilmadi");
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/* Lock the order row (tenancy-checked) for the rest of the transaction */
async function lockOrder(tx: Tx, ctx: StudioCtx, orderId: string) {
  if (!UUID_RE.test(orderId)) throw new HttpError(404, "not_found", "Buyurtma topilmadi");
  const { rows } = await tx.execute<{ total: string; status: string; lost_at: string | null }>(sql`
    select total, status, lost_at from orders where id = ${orderId} and studio_id = ${ctx.studio.id} for update`);
  if (!rows[0]) throw new HttpError(404, "not_found", "Buyurtma topilmadi");
  if (rows[0].lost_at) throw new HttpError(409, "lead_lost", "Yoʻqotilgan soʻrovning smetasini oʻzgartirib boʻlmaydi");
  if (rows[0].status === "cancelled") throw new HttpError(409, "order_cancelled", "Bekor qilingan buyurtmaning smetasini oʻzgartirib boʻlmaydi");
  return Number(rows[0].total);
}

async function syncTotal(tx: Tx, orderId: string) {
  const { rows } = await tx.execute<{ total: string }>(sql`
    update orders set total = s.sum, updated_at = now()
    from (select coalesce(sum(qty::bigint * unit_price), 0) as sum, count(*) as n from order_items where order_id = ${orderId}) s
    where orders.id = ${orderId} and s.n > 0
    returning orders.total`);
  return rows[0] ? Number(rows[0].total) : null;
}

async function itemAudit(tx: Tx, ctx: StudioCtx, orderId: string, op: "add" | "edit" | "delete", title: string, from: number, to: number | null) {
  await audit(tx, {
    studioId: ctx.studio.id,
    actorId: ctx.user.id,
    entity: "order",
    entityId: orderId,
    action: "items",
    diff: { op, title, ...(to != null && to !== from ? { total: [from, to] } : {}) },
  });
}

export async function addItem(ctx: StudioCtx, orderId: string, input: z.infer<typeof itemSchema>) {
  await db.transaction(async (tx) => {
    const before = await lockOrder(tx, ctx, orderId);
    const { rows } = await tx.execute<{ n: string; pos: string | null }>(sql`select count(*) as n, max(position) as pos from order_items where order_id = ${orderId}`);
    if (Number(rows[0].n) >= MAX_ITEMS) throw new HttpError(409, "too_many_items", `Smetada koʻpi bilan ${MAX_ITEMS} ta qator`);
    await tx.insert(schema.orderItems).values({ orderId, ...input, position: Number(rows[0].pos ?? -1) + 1 });
    await itemAudit(tx, ctx, orderId, "add", input.title, before, await syncTotal(tx, orderId));
  });
  return withWarnings(ctx, orderId);
}

export async function patchItem(ctx: StudioCtx, orderId: string, itemId: string, input: z.infer<typeof itemPatchSchema>) {
  if (!UUID_RE.test(itemId)) throw itemNotFound();
  await db.transaction(async (tx) => {
    const before = await lockOrder(tx, ctx, orderId);
    const [row] = await tx
      .update(schema.orderItems)
      .set({ ...input, updatedAt: new Date() })
      .where(and(eq(schema.orderItems.id, itemId), eq(schema.orderItems.orderId, orderId)))
      .returning({ title: schema.orderItems.title });
    if (!row) throw itemNotFound();
    await itemAudit(tx, ctx, orderId, "edit", row.title, before, await syncTotal(tx, orderId));
  });
  return withWarnings(ctx, orderId);
}

export async function deleteItem(ctx: StudioCtx, orderId: string, itemId: string) {
  if (!UUID_RE.test(itemId)) throw itemNotFound();
  await db.transaction(async (tx) => {
    const before = await lockOrder(tx, ctx, orderId);
    const [row] = await tx
      .delete(schema.orderItems)
      .where(and(eq(schema.orderItems.id, itemId), eq(schema.orderItems.orderId, orderId)))
      .returning({ title: schema.orderItems.title });
    if (!row) throw itemNotFound();
    await itemAudit(tx, ctx, orderId, "delete", row.title, before, await syncTotal(tx, orderId));
  });
  return withWarnings(ctx, orderId);
}

/* A smaller smeta can drop the total under what's already paid, or under the avans asked for */
async function withWarnings(ctx: StudioCtx, orderId: string) {
  const order = await getOrder(ctx, orderId);
  const warnings: string[] = [];
  if (order.balance < 0) warnings.push("overpaid");
  if (order.deposit != null && order.deposit > order.total) warnings.push("deposit_exceeds_total");
  return { order, warnings };
}

/* ── public links (offer · crew) ── */
const newToken = () => randomBytes(16).toString("base64url"); // 22 chars, 128 bits

/* Idempotent: the live link of this kind, made if missing. A link already sent keeps working.
   `createdBy` null = made by the system (the bot attaching the crew sheet to a task). */
export async function ensureLink(studioId: string, orderId: string, kind: "offer" | "crew", opts: { lang?: "uz" | "ru"; createdBy: string | null }) {
  const live = await liveLink(orderId, kind);
  if (live) {
    if (opts.lang && live.lang !== opts.lang) await db.update(schema.orderLinks).set({ lang: opts.lang }).where(eq(schema.orderLinks.id, live.id));
    return { ...live, lang: opts.lang ?? live.lang };
  }
  try {
    return await db.transaction(async (tx) => {
      const [l] = await tx.insert(schema.orderLinks).values({ orderId, kind, token: newToken(), lang: opts.lang ?? "uz", createdBy: opts.createdBy }).returning();
      await audit(tx, { studioId, actorId: opts.createdBy, entity: "order", entityId: orderId, action: kind, diff: { op: "create", ...(kind === "offer" ? { lang: l.lang } : {}) } });
      return l;
    });
  } catch (e) {
    // a teammate (or the bot) created it a moment ago (order_links_live) — use theirs
    if ((e as { cause?: { code?: string } }).cause?.code !== "23505") throw e;
    return (await liveLink(orderId, kind))!;
  }
}

async function revokeLink(ctx: StudioCtx, orderId: string, kind: "offer" | "crew") {
  await getOrder(ctx, orderId); // tenancy
  await db.transaction(async (tx) => {
    const rows = await tx
      .update(schema.orderLinks)
      .set({ revokedAt: new Date() })
      .where(and(eq(schema.orderLinks.orderId, orderId), eq(schema.orderLinks.kind, kind), isNull(schema.orderLinks.revokedAt)))
      .returning({ id: schema.orderLinks.id });
    if (rows.length) await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "order", entityId: orderId, action: kind, diff: { op: "revoke" } });
  });
  return { order: await getOrder(ctx, orderId) };
}

async function openOrder(ctx: StudioCtx, orderId: string, what: string) {
  const order = await getOrder(ctx, orderId);
  if (order.status === "cancelled") throw new HttpError(409, "order_cancelled", `Bekor qilingan buyurtmaga ${what} yaratib boʻlmaydi`);
  if (order.lead?.lostAt) throw new HttpError(409, "lead_lost", `Yoʻqotilgan soʻrovga ${what} yaratib boʻlmaydi`);
  return order;
}

export async function ensureOffer(ctx: StudioCtx, orderId: string, lang: "uz" | "ru") {
  await openOrder(ctx, orderId, "taklif");
  await ensureLink(ctx.studio.id, orderId, "offer", { lang, createdBy: ctx.user.id });
  return { order: await getOrder(ctx, orderId) };
}
export const revokeOffer = (ctx: StudioCtx, orderId: string) => revokeLink(ctx, orderId, "offer");

export async function ensureCrew(ctx: StudioCtx, orderId: string) {
  const order = await openOrder(ctx, orderId, "ekipaj varagʻi");
  if (order.status === "inquiry") throw new HttpError(409, "inquiry", "Ekipaj varagʻi buyurtma uchun — avval soʻrovni buyurtmaga aylantiring");
  await ensureLink(ctx.studio.id, orderId, "crew", { createdBy: ctx.user.id });
  return { order: await getOrder(ctx, orderId) };
}
export const revokeCrew = (ctx: StudioCtx, orderId: string) => revokeLink(ctx, orderId, "crew");
