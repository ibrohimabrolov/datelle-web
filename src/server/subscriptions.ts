import "server-only";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { BRAND } from "@/config/brand";
import { db, schema } from "./db";
import { HttpError } from "./http";
import { addDays, dayShort, isISODate, todayISO } from "@/lib/dates";
import { deriveSubscription, nextPeriod, SUB_METHODS, type Subscription } from "@/lib/studio/subscription";
import { callTelegram } from "./telegram/api";
import { botConfig, panelUrl } from "./telegram/config";
import { escapeHtml, formatSum } from "./telegram/messages";

/* ───────────────────────────────────────────────
   Subscriptions — manual billing (admin records payments), see schema.subscriptionPayments.
   ─────────────────────────────────────────────── */

// Pass the id value, not the studios.id column: inside a select drizzle renders a column unqualified,
// and a bare "id" would bind to subscription_payments.id in the subquery
const paidUntilSql = (studioId: string) =>
  sql<string | null>`(select max(p.period_to)::text from subscription_payments p where p.studio_id = ${studioId} and p.voided_at is null)`;

export async function loadSubscription(studioId: string, today = todayISO()): Promise<Subscription> {
  const [r] = await db
    .select({ trial: schema.studios.trialEndsAt, paid: paidUntilSql(studioId) })
    .from(schema.studios)
    .where(eq(schema.studios.id, studioId));
  if (!r) throw new HttpError(404, "not_found", "Studiya topilmadi");
  return deriveSubscription(r.trial, r.paid, today);
}

/* ── admin: list ── */
type ListRow = {
  id: string; name: string; category: "dekor" | "floristika"; plan: "founding" | "standard"; trial_ends_at: string | null; created_at: string;
  owner_name: string | null; owner_username: string | null; members: number; orders: number; last_activity: string | null;
  paid_until: string | null; total_paid: string;
};

export async function adminStudios() {
  const today = todayISO();
  const { rows } = await db.execute<ListRow>(sql`
    select s.id, s.name, s.category, s.plan, s.trial_ends_at::text, s.created_at,
           u.name as owner_name, u.telegram_username as owner_username,
           (select count(*)::int from studio_members m where m.studio_id = s.id) as members,
           (select count(*)::int from orders o where o.studio_id = s.id and o.status in ('active', 'done')) as orders,
           (select max(e.created_at) from studio_events e where e.studio_id = s.id) as last_activity,
           (select max(p.period_to)::text from subscription_payments p where p.studio_id = s.id and p.voided_at is null) as paid_until,
           (select coalesce(sum(p.amount), 0) from subscription_payments p where p.studio_id = s.id and p.voided_at is null) as total_paid
    from studios s
    left join studio_members om on om.studio_id = s.id and om.role = 'owner'
    left join users u on u.id = om.user_id
    order by s.created_at desc
  `);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    category: r.category,
    plan: r.plan,
    createdAt: new Date(r.created_at).toISOString(),
    owner: { name: r.owner_name, username: r.owner_username },
    members: r.members,
    orders: r.orders,
    lastActivity: r.last_activity ? new Date(r.last_activity).toISOString() : null,
    totalPaid: Number(r.total_paid),
    subscription: deriveSubscription(r.trial_ends_at, r.paid_until, today),
  }));
}

const assertId = (id: string) => {
  if (!z.uuid().safeParse(id).success) throw new HttpError(404, "not_found", "Topilmadi");
};

export async function adminStudio(id: string) {
  assertId(id);
  const all = await adminStudios();
  const studio = all.find((s) => s.id === id);
  if (!studio) throw new HttpError(404, "not_found", "Studiya topilmadi");
  const payments = await db
    .select()
    .from(schema.subscriptionPayments)
    .where(eq(schema.subscriptionPayments.studioId, id))
    .orderBy(desc(schema.subscriptionPayments.periodTo), desc(schema.subscriptionPayments.createdAt));
  return {
    studio,
    payments: payments.map((p) => ({ ...p, createdAt: p.createdAt.toISOString(), voidedAt: p.voidedAt?.toISOString() ?? null })),
  };
}

/* ── admin: record a payment ── */
const isoDate = z.string().refine(isISODate, "Sana notoʻgʻri");
export const subPaymentSchema = z
  .object({
    amount: z.number().int().min(0, "Summa manfiy boʻlmaydi").max(100_000_000, "Summa juda katta"),
    months: z.number().int().min(1).max(36).optional(),
    days: z.number().int().min(1).max(1095).optional(),
    method: z.enum(Object.keys(SUB_METHODS) as [keyof typeof SUB_METHODS, ...(keyof typeof SUB_METHODS)[]]),
    paidOn: isoDate,
    note: z.string().trim().max(200).optional(),
    notify: z.boolean().default(true),
  })
  .refine((v) => !!v.months !== !!v.days, { message: "Oy yoki kunni tanlang", path: ["months"] });

export async function addSubscriptionPayment(studioId: string, input: z.infer<typeof subPaymentSchema>) {
  assertId(studioId);
  const today = todayISO();
  if (input.paidOn > today) throw new HttpError(422, "bad_date", "Toʻlov sanasi kelajakda boʻlmaydi", { fields: { paidOn: "Bugundan keyin boʻlmaydi" } });
  const result = await db.transaction(async (tx) => {
    // Serialize per studio: two quick clicks must not produce overlapping periods
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"sub:" + studioId}))`);
    const [s] = await tx
      .select({ trial: schema.studios.trialEndsAt, paid: paidUntilSql(studioId), plan: schema.studios.plan })
      .from(schema.studios)
      .where(eq(schema.studios.id, studioId));
    if (!s) throw new HttpError(404, "not_found", "Studiya topilmadi");
    const sub = deriveSubscription(s.trial, s.paid, today);
    const period = nextPeriod(sub, input.months ? { months: input.months } : { days: input.days! }, today);
    const [row] = await tx
      .insert(schema.subscriptionPayments)
      .values({ studioId, amount: input.amount, periodFrom: period.from, periodTo: period.to, method: input.method, paidOn: input.paidOn, note: input.note || null })
      .returning();
    if (s.plan !== "standard") await tx.update(schema.studios).set({ plan: "standard", updatedAt: new Date() }).where(eq(schema.studios.id, studioId));
    await tx.insert(schema.studioEvents).values({
      studioId,
      actorId: null,
      entity: "subscription",
      entityId: row.id,
      action: "payment",
      diff: { amount: input.amount, from: period.from, to: period.to, method: input.method },
    });
    return row;
  });
  if (input.notify) await notifyOwner(studioId, paidMessage(result.periodTo, result.amount)).catch((e) => console.warn("[sub] notify failed", e));
  return adminStudio(studioId);
}

export async function voidSubscriptionPayment(studioId: string, paymentId: string) {
  assertId(studioId);
  assertId(paymentId);
  const [row] = await db
    .update(schema.subscriptionPayments)
    .set({ voidedAt: new Date() })
    .where(and(eq(schema.subscriptionPayments.id, paymentId), eq(schema.subscriptionPayments.studioId, studioId), isNull(schema.subscriptionPayments.voidedAt)))
    .returning();
  if (!row) throw new HttpError(404, "not_found", "Toʻlov topilmadi");
  await db.insert(schema.studioEvents).values({ studioId, actorId: null, entity: "subscription", entityId: row.id, action: "void", diff: { amount: row.amount } });
  return adminStudio(studioId);
}

export const trialSchema = z.object({ trialEndsAt: isoDate });
export async function setTrialEnd(studioId: string, trialEndsAt: string) {
  assertId(studioId);
  const today = todayISO();
  if (trialEndsAt > addDays(today, 365)) throw new HttpError(422, "bad_date", "Bir yildan uzoq boʻlmaydi", { fields: { trialEndsAt: "Bir yil ichida" } });
  const [before] = await db.select({ t: schema.studios.trialEndsAt }).from(schema.studios).where(eq(schema.studios.id, studioId));
  if (!before) throw new HttpError(404, "not_found", "Studiya topilmadi");
  await db.update(schema.studios).set({ trialEndsAt, updatedAt: new Date() }).where(eq(schema.studios.id, studioId));
  await db.insert(schema.studioEvents).values({ studioId, actorId: null, entity: "subscription", entityId: studioId, action: "trial", diff: { trialEndsAt: [before.t, trialEndsAt] } });
  return adminStudio(studioId);
}

/* ── Telegram to the owner ── */
const settingsButton = () => ({ inline_keyboard: [[{ text: "Floreal’ni ochish", web_app: { url: `${panelUrl()}/sozlamalar#obuna` } }]] });

export const paidMessage = (to: string, amount: number) =>
  `✅ Toʻlov qabul qilindi${amount ? ` — ${formatSum(amount)}` : ""}.\nObuna <b>${dayShort(to)}</b>gacha faol. Rahmat!`;
export const endingMessage = (studio: string, endsOn: string, days: number) =>
  `⏳ <b>${escapeHtml(studio)}</b>: obuna ${days === 0 ? "bugun" : days === 1 ? "ertaga" : `${days} kundan keyin`} tugaydi (${dayShort(endsOn)}).\nMaʼlumotlaringiz saqlanadi — uzaytirish uchun @${BRAND.supportUsername} ga yozing.`;
export const endedMessage = (studio: string) =>
  `<b>${escapeHtml(studio)}</b>: obuna muddati tugadi. Maʼlumotlaringiz saqlanadi va hech narsa yopilmaydi — davom etish uchun @${BRAND.supportUsername} ga yozing.`;

async function ownerChat(studioId: string) {
  const [r] = await db
    .select({ chat: schema.users.telegramId })
    .from(schema.studioMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.studioMembers.userId))
    .where(and(eq(schema.studioMembers.studioId, studioId), eq(schema.studioMembers.role, "owner")));
  return r?.chat ?? null;
}

async function notifyOwner(studioId: string, text: string) {
  const bot = botConfig();
  const chat = await ownerChat(studioId);
  if (!bot || !chat) return false;
  await callTelegram(bot.token, "sendMessage", { chat_id: chat, text, parse_mode: "HTML", reply_markup: settingsButton() });
  return true;
}

/* Daily cron: remind the owner 3 days and 1 day before coverage ends, and the day after it ended.
   Comp studios and studios without an owner Telegram id are skipped. */
export async function subscriptionNotices(today = todayISO()) {
  const list = await adminStudios();
  const due = list.filter((s) => s.subscription.daysLeft !== null && [3, 1, -1].includes(s.subscription.daysLeft));
  let sent = 0;
  for (const s of due) {
    const { daysLeft, endsOn } = s.subscription;
    const text = daysLeft! < 0 ? endedMessage(s.name) : endingMessage(s.name, endsOn!, daysLeft!);
    try {
      if (await notifyOwner(s.id, text)) sent++;
    } catch (e) {
      console.warn("[sub] notice failed", s.id, e);
    }
  }
  return { due: due.length, sent, today };
}
