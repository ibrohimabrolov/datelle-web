import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { docMoney, type DocLang } from "@/lib/studio/clientDocs";
import { OFFER_TOKEN_RE } from "@/lib/studio/offer";
import { db, schema } from "./db";
import { HttpError } from "./http";
import { audit } from "./panel/auth";
import { sendWithRetry } from "./telegram/api";
import { botToken, panelUrl } from "./telegram/config";
import { escapeHtml } from "./telegram/messages";
import { dayShort } from "@/lib/dates";
import { eventLabel } from "@/lib/studio/calendar";

/* Public side of the client offer — no session, the token is the key.
   Shows only what the client needs: no internal notes, no payments, no phone numbers. */

export type PublicOffer = {
  state: "open" | "accepted" | "closed";
  lang: DocLang;
  studio: { name: string; category: "dekor" | "floristika"; hasLogo: boolean };
  contact: string | null; // Telegram username of the teammate who made the link — "Savol berish"
  client: string;
  date: string;
  eventType: string;
  venue: string | null;
  guests: number | null;
  total: number;
  deposit: number | null;
  items: { title: string; detail: string | null; qty: number; unitPrice: number }[];
  acceptedAt: string | null;
};

/* Link previews (Telegram, WhatsApp…) fetch the page too — they shouldn't count as the client looking */
const PREVIEW_UA = /bot|crawler|spider|preview|facebookexternalhit|whatsapp|slack|discord/i;
export const isPreviewAgent = (ua: string | null) => !!ua && PREVIEW_UA.test(ua);

async function findLink(token: string) {
  if (!OFFER_TOKEN_RE.test(token)) return null;
  const [row] = await db
    .select({
      linkId: schema.orderLinks.id,
      lang: schema.orderLinks.lang,
      revokedAt: schema.orderLinks.revokedAt,
      acceptedAt: schema.orderLinks.acceptedAt,
      orderId: schema.orders.id,
      studioId: schema.orders.studioId,
      status: schema.orders.status,
      client: schema.orders.clientName,
      date: schema.orders.eventDate,
      eventType: schema.orders.eventType,
      venue: schema.orders.venue,
      guests: schema.orders.guests,
      total: schema.orders.total,
      deposit: schema.orders.deposit,
      studio: schema.studios.name,
      category: schema.studios.category,
      logo: schema.studios.logoFileId,
      contact: schema.users.telegramUsername,
    })
    .from(schema.orderLinks)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderLinks.orderId))
    .innerJoin(schema.studios, eq(schema.studios.id, schema.orders.studioId))
    .leftJoin(schema.users, eq(schema.users.id, schema.orderLinks.createdBy))
    .where(and(eq(schema.orderLinks.token, token), eq(schema.orderLinks.kind, "offer")));
  return row ?? null;
}

export async function loadOffer(token: string, opts: { countView: boolean }): Promise<PublicOffer | null> {
  const l = await findLink(token);
  if (!l) return null;
  const closed = !!l.revokedAt || l.status === "cancelled";
  const state = closed ? "closed" : l.acceptedAt ? "accepted" : "open";
  const items =
    state === "closed"
      ? []
      : await db
          .select({ title: schema.orderItems.title, detail: schema.orderItems.detail, qty: schema.orderItems.qty, unitPrice: schema.orderItems.unitPrice })
          .from(schema.orderItems)
          .where(eq(schema.orderItems.orderId, l.orderId))
          .orderBy(asc(schema.orderItems.position), asc(schema.orderItems.createdAt));
  if (opts.countView && state === "open") {
    await db
      .update(schema.orderLinks)
      .set({ viewCount: sql`${schema.orderLinks.viewCount} + 1`, firstViewedAt: sql`coalesce(${schema.orderLinks.firstViewedAt}, now())`, lastViewedAt: sql`now()` })
      .where(eq(schema.orderLinks.id, l.linkId));
  }
  return {
    state,
    lang: l.lang === "ru" ? "ru" : "uz",
    studio: { name: l.studio, category: l.category, hasLogo: !!l.logo },
    contact: l.contact ?? null,
    client: l.client,
    date: l.date,
    eventType: l.eventType,
    venue: l.venue,
    guests: l.guests,
    total: l.total,
    deposit: l.deposit,
    items,
    acceptedAt: l.acceptedAt?.toISOString() ?? null,
  };
}

/* The studio logo for the offer header (public only through a live offer link) */
export async function offerLogo(token: string) {
  const l = await findLink(token);
  if (!l || l.revokedAt || !l.logo) return null;
  const [f] = await db.select({ mime: schema.files.mime, data: schema.files.data }).from(schema.files).where(eq(schema.files.id, l.logo));
  return f ?? null;
}

/* "Qabul qilaman". Idempotent — a second tap (or a retry after a flaky network) is a no-op. */
export async function acceptOffer(token: string) {
  const l = await findLink(token);
  if (!l) throw new HttpError(404, "not_found", "Taklif topilmadi");
  if (l.revokedAt || l.status === "cancelled") throw new HttpError(409, "offer_closed", "Bu taklif endi amal qilmaydi");
  if (l.acceptedAt) return { acceptedAt: l.acceptedAt.toISOString(), first: false };

  const accepted = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.orderLinks)
      .set({ acceptedAt: new Date(), lastViewedAt: new Date() })
      .where(and(eq(schema.orderLinks.id, l.linkId), isNull(schema.orderLinks.acceptedAt), isNull(schema.orderLinks.revokedAt)))
      .returning({ at: schema.orderLinks.acceptedAt });
    if (!row) return null; // raced with another tap
    await audit(tx, { studioId: l.studioId, actorId: null, entity: "order", entityId: l.orderId, action: "offer", diff: { op: "accept", total: l.total, deposit: l.deposit } });
    return row.at!;
  });
  if (!accepted) return { acceptedAt: new Date().toISOString(), first: false };
  await tellTeam(l).catch((e) => console.warn("[offer] notify failed", e));
  return { acceptedAt: accepted.toISOString(), first: true };
}

/* Owner and managers (reminders on) hear about it right away — the next step (avans) is theirs */
async function tellTeam(l: NonNullable<Awaited<ReturnType<typeof findLink>>>) {
  const token = botToken();
  if (!token) return;
  const { rows } = await db.execute<{ chat: string }>(sql`
    select u.telegram_id::text as chat from studio_members m join users u on u.id = m.user_id
    where m.studio_id = ${l.studioId} and m.reminders_on and u.telegram_id is not null`);
  const text = [
    `✅ <b>${escapeHtml(l.client)}</b> taklifni qabul qildi`,
    `${dayShort(l.date)} · ${escapeHtml(eventLabel(l.eventType).toLowerCase())} · ${docMoney(l.total, "uz")}`,
    l.deposit ? `Avans: <b>${docMoney(l.deposit, "uz")}</b> — mijozga yozing.` : "Mijozga yozib, avansni kelishib oling.",
  ].join("\n");
  const url = `${panelUrl().replace(/\/$/, "")}/buyurtmalar/${l.orderId}`;
  for (const r of rows)
    await sendWithRetry(token, "sendMessage", {
      chat_id: Number(r.chat),
      text,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[{ text: "Buyurtmani ochish", web_app: { url } }]] },
    }).catch(() => {});
}
