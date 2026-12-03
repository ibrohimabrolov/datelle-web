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
  const { rows } = await tx.execute<{ total: string; status: string }>(sql`
    select total, status from orders where id = ${orderId} and studio_id = ${ctx.studio.id} for update`);
  if (!rows[0]) throw new HttpError(404, "not_found", "Buyurtma topilmadi");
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

/* ── offer link ── */
const newToken = () => randomBytes(16).toString("base64url"); // 22 chars, 128 bits

/* Idempotent: returns the live link, switching its language if asked. A new link is only made
   when there is none — so a link already sent to the client keeps working. */
export async function ensureOffer(ctx: StudioCtx, orderId: string, lang: "uz" | "ru") {
  const order = await getOrder(ctx, orderId);
  if (order.status === "cancelled") throw new HttpError(409, "order_cancelled", "Bekor qilingan buyurtmaga taklif yuborib boʻlmaydi");
  const live = await liveLink(orderId, "offer");
  if (live) {
    if (live.lang !== lang) await db.update(schema.orderLinks).set({ lang }).where(eq(schema.orderLinks.id, live.id));
  } else {
    try {
      await db.transaction(async (tx) => {
        await tx.insert(schema.orderLinks).values({ orderId, kind: "offer", token: newToken(), lang, createdBy: ctx.user.id });
        await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "order", entityId: orderId, action: "offer", diff: { op: "create", lang } });
      });
    } catch (e) {
      // a teammate created it a moment ago (order_links_live) — use theirs
      if ((e as { cause?: { code?: string } }).cause?.code !== "23505") throw e;
    }
  }
  return { order: await getOrder(ctx, orderId) };
}

export async function revokeOffer(ctx: StudioCtx, orderId: string) {
  await getOrder(ctx, orderId); // tenancy
  await db.transaction(async (tx) => {
    const rows = await tx
      .update(schema.orderLinks)
      .set({ revokedAt: new Date() })
      .where(and(eq(schema.orderLinks.orderId, orderId), eq(schema.orderLinks.kind, "offer"), isNull(schema.orderLinks.revokedAt)))
      .returning({ id: schema.orderLinks.id });
    if (rows.length) await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "order", entityId: orderId, action: "offer", diff: { op: "revoke" } });
  });
  return { order: await getOrder(ctx, orderId) };
}
