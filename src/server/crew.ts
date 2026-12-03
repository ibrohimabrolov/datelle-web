import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { addDays, dayShort, todayISO } from "@/lib/dates";
import { eventLabel } from "@/lib/studio/calendar";
import { OFFER_TOKEN_RE } from "@/lib/studio/offer";
import { db, schema } from "./db";
import { HttpError } from "./http";
import { audit } from "./panel/auth";
import { sendWithRetry } from "./telegram/api";
import { botToken, panelUrl } from "./telegram/config";
import { escapeHtml } from "./telegram/messages";

/* Tadbir kuni varagʻi (Figma v1.1 · 13, C1) — one page for the hired crew: where, when, who, what to take.
   Public by token (crew don't sign in). It shows the client's phone, so it closes on its own two days
   after the event, and with the order cancelled or the link revoked. The checklist is shared: every
   crew member sees the same ticks (stored on the link row, meta.checked). */

export const CREW_OPEN_DAYS = 2;
export type CrewLine = { key: string; title: string; note: string | null; prop: boolean; checked: boolean };
export type CrewSheet = {
  state: "open" | "closed";
  studio: string;
  contact: string | null; // studio owner's Telegram username
  code: string;
  client: string;
  phone: string;
  date: string;
  eventType: string;
  venue: string | null;
  guests: number | null;
  notes: string | null;
  tasks: { id: string; kind: string; day: string; startsAt: string; endsAt: string | null; place: string | null; note: string | null; crew: string[] }[];
  team: { name: string; role: string; phone: string | null }[];
  lines: CrewLine[];
  doneAt: string | null;
};
type Meta = { checked?: string[]; doneAt?: string; doneBy?: string | null };

async function findLink(token: string) {
  if (!OFFER_TOKEN_RE.test(token)) return null;
  const [row] = await db
    .select({
      linkId: schema.orderLinks.id,
      revokedAt: schema.orderLinks.revokedAt,
      meta: schema.orderLinks.meta,
      orderId: schema.orders.id,
      studioId: schema.orders.studioId,
      status: schema.orders.status,
      code: schema.orders.code,
      client: schema.orders.clientName,
      phone: schema.orders.clientPhone,
      date: schema.orders.eventDate,
      eventType: schema.orders.eventType,
      venue: schema.orders.venue,
      guests: schema.orders.guests,
      notes: schema.orders.notes,
      studio: schema.studios.name,
    })
    .from(schema.orderLinks)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderLinks.orderId))
    .innerJoin(schema.studios, eq(schema.studios.id, schema.orders.studioId))
    .where(and(eq(schema.orderLinks.token, token), eq(schema.orderLinks.kind, "crew")));
  return row ?? null;
}
const isOpen = (l: NonNullable<Awaited<ReturnType<typeof findLink>>>) => !l.revokedAt && l.status !== "cancelled" && l.date >= addDays(todayISO(), -CREW_OPEN_DAYS);

export async function loadCrew(token: string): Promise<CrewSheet | null> {
  const l = await findLink(token);
  if (!l) return null;
  const meta = (l.meta ?? {}) as Meta;
  const base = { studio: l.studio, code: l.code, client: l.client, date: l.date, eventType: l.eventType, doneAt: meta.doneAt ?? null };
  if (!isOpen(l))
    return { ...base, state: "closed", contact: null, phone: "", venue: null, guests: null, notes: null, tasks: [], team: [], lines: [] };

  const [{ rows: owner }, { rows: tasks }, items, props] = await Promise.all([
    db.execute<{ username: string | null }>(sql`
      select u.telegram_username as username from studio_members m join users u on u.id = m.user_id
      where m.studio_id = ${l.studioId} and m.role = 'owner'`),
    db.execute<{ id: string; kind: string; day: string; starts_at: string; ends_at: string | null; place: string | null; note: string | null; crew: { name: string; role: string; phone: string | null; declined: boolean }[] | null }>(sql`
      select t.id, t.kind, t.day::text, t.starts_at, t.ends_at, t.place, t.note,
             (select json_agg(json_build_object('name', s.name, 'role', s.role, 'phone', s.phone, 'declined', ts.declined_at is not null) order by ts.created_at)
                from task_staff ts join staff s on s.id = ts.staff_id and s.deleted_at is null where ts.task_id = t.id) as crew
      from tasks t where t.order_id = ${l.orderId} and t.deleted_at is null
      order by t.day, t.starts_at`),
    db
      .select({ id: schema.orderItems.id, title: schema.orderItems.title, detail: schema.orderItems.detail, qty: schema.orderItems.qty })
      .from(schema.orderItems)
      .where(eq(schema.orderItems.orderId, l.orderId))
      .orderBy(asc(schema.orderItems.position), asc(schema.orderItems.createdAt)),
    db
      .select({ id: schema.propBookings.id, name: schema.props.name, qty: schema.propBookings.qty })
      .from(schema.propBookings)
      .innerJoin(schema.props, eq(schema.props.id, schema.propBookings.propId))
      .where(and(eq(schema.propBookings.orderId, l.orderId), isNull(schema.props.deletedAt)))
      .orderBy(asc(schema.props.name)),
  ]);

  const checked = new Set(meta.checked ?? []);
  const team = new Map<string, { name: string; role: string; phone: string | null }>();
  for (const t of tasks) for (const c of t.crew ?? []) if (!c.declined && !team.has(c.name)) team.set(c.name, { name: c.name, role: c.role, phone: c.phone });
  return {
    ...base,
    state: "open",
    contact: owner[0]?.username ?? null,
    phone: l.phone,
    venue: l.venue,
    guests: l.guests,
    notes: l.notes,
    tasks: tasks.map((t) => ({ id: t.id, kind: t.kind, day: t.day, startsAt: t.starts_at, endsAt: t.ends_at, place: t.place, note: t.note, crew: (t.crew ?? []).filter((c) => !c.declined).map((c) => c.name) })),
    team: [...team.values()],
    lines: [
      ...items.map((i) => ({ key: `i:${i.id}`, title: i.title, note: [i.qty > 1 ? `${i.qty} ta` : null, i.detail].filter(Boolean).join(" · ") || null, prop: false, checked: checked.has(`i:${i.id}`) })),
      ...props.map((p) => ({ key: `p:${p.id}`, title: p.name, note: `${p.qty} ta · rekvizit`, prop: true, checked: checked.has(`p:${p.id}`) })),
    ],
  };
}

const KEY_RE = /^[ip]:[0-9a-f-]{36}$/;
const closed = () => new HttpError(409, "sheet_closed", "Bu varaq endi yopilgan");

/* Tick / untick one line. Row lock keeps two crew phones from overwriting each other's ticks. */
export async function checkLine(token: string, key: string, on: boolean) {
  if (!KEY_RE.test(key)) throw new HttpError(422, "validation", "Notoʻgʻri qator");
  const l = await findLink(token);
  if (!l) throw new HttpError(404, "not_found", "Varaq topilmadi");
  if (!isOpen(l)) throw closed();
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ meta: Meta | null }>(sql`select meta from order_links where id = ${l.linkId} for update`);
    const meta = rows[0]?.meta ?? {};
    const set = new Set(meta.checked ?? []);
    if (on) set.add(key);
    else set.delete(key);
    const checked = [...set].slice(0, 500);
    await tx.update(schema.orderLinks).set({ meta: { ...meta, checked } }).where(eq(schema.orderLinks.id, l.linkId));
    return { checked };
  });
}

/* "Montaj tugadi" — once; the owner and managers hear about it */
export async function markDone(token: string) {
  const l = await findLink(token);
  if (!l) throw new HttpError(404, "not_found", "Varaq topilmadi");
  if (!isOpen(l)) throw closed();
  const doneAt = await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ meta: Meta | null }>(sql`select meta from order_links where id = ${l.linkId} for update`);
    const meta = rows[0]?.meta ?? {};
    if (meta.doneAt) return null;
    const at = new Date().toISOString();
    await tx.update(schema.orderLinks).set({ meta: { ...meta, doneAt: at } }).where(eq(schema.orderLinks.id, l.linkId));
    await audit(tx, { studioId: l.studioId, actorId: null, entity: "order", entityId: l.orderId, action: "crew", diff: { op: "done" } });
    return at;
  });
  if (!doneAt) return { doneAt: ((l.meta ?? {}) as Meta).doneAt ?? null, first: false };
  await tellTeam(l).catch((e) => console.warn("[crew] notify failed", e));
  return { doneAt, first: true };
}

async function tellTeam(l: NonNullable<Awaited<ReturnType<typeof findLink>>>) {
  const token = botToken();
  if (!token) return;
  const { rows } = await db.execute<{ chat: string }>(sql`
    select u.telegram_id::text as chat from studio_members m join users u on u.id = m.user_id
    where m.studio_id = ${l.studioId} and m.reminders_on and u.telegram_id is not null`);
  const text = `✅ Montaj tugadi — <b>${escapeHtml(l.client)}</b>, ${dayShort(l.date)} · ${escapeHtml(eventLabel(l.eventType).toLowerCase())}\nEkipaj varaqda belgiladi.`;
  const url = `${panelUrl().replace(/\/$/, "")}/buyurtmalar/${l.orderId}`;
  for (const r of rows)
    await sendWithRetry(token, "sendMessage", { chat_id: Number(r.chat), text, parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "Buyurtmani ochish", web_app: { url } }]] } }).catch(() => {});
}
