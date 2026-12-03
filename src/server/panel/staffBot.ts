import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { addDays, dayLabel, todayISO } from "@/lib/dates";
import { eventLabel } from "@/lib/studio/calendar";
import { kindLabel } from "@/lib/studio/team";
import { db, schema } from "../db";
import { HttpError } from "../http";
import { callTelegram, sendWithRetry, TelegramError } from "../telegram/api";
import { botConfig, botUsername } from "../telegram/config";
import { escapeHtml, parseCommand, type SendMessage, type TgUpdate } from "../telegram/messages";
import { audit, type StudioCtx } from "./auth";
import { UUID_RE } from "@/server/ids";
import { SITE_URL } from "@/config/site";
import { crewPath } from "@/lib/studio/offer";
import { ensureLink } from "./smeta";
import { sha256Hex } from "@/server/ids";

/* Jamoa jadvali · 2-bosqich — the crew in Telegram.
   1. The owner/manager shares t.me/<bot>?start=staff_<token> (7 days, one-time). Opening it binds
      that Telegram account to the staff row; crew never sign in to the panel.
   2. Assigning a linked person sends the task with «Tasdiqlayman / Bora olmayman»; after confirming,
      «Bajarildi». A decline is passed on to the studio team at once.
   3. 20:00 the evening before (daily cron) everyone gets tomorrow's jobs.
   Callback data: tk:<ok|no|done>:<taskId> (≤ 64 bytes) — the person is the Telegram sender, checked
   against the linked staff assigned to that task. */

const LINK_DAYS = 7;
const STAFF_RE = /^staff_([A-Za-z0-9_-]{20,40})$/;
const CB_RE = /^tk:(ok|no|done):([0-9a-f-]{36})$/;

export const parseStaffStart = (param: string | undefined) => (param ? STAFF_RE.exec(param)?.[1] : undefined);
export function parseTaskCallback(data: string | undefined) {
  const m = data ? CB_RE.exec(data) : null;
  return m ? { action: m[1] as "ok" | "no" | "done", taskId: m[2] } : null;
}

/* ── panel side: link / unlink ── */
async function staffOf(ctx: StudioCtx, id: string) {
  if (!UUID_RE.test(id)) throw new HttpError(404, "not_found", "Xodim topilmadi");
  const [s] = await db.select().from(schema.staff).where(and(eq(schema.staff.id, id), eq(schema.staff.studioId, ctx.studio.id), isNull(schema.staff.deletedAt)));
  if (!s) throw new HttpError(404, "not_found", "Xodim topilmadi");
  return s;
}

export async function createStaffLink(ctx: StudioCtx, id: string) {
  const s = await staffOf(ctx, id);
  const bot = botUsername();
  if (!bot) throw new HttpError(503, "bot_disabled", "Bot sozlanmagan");
  const token = randomBytes(18).toString("base64url");
  const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
  await db.update(schema.staff).set({ linkTokenHash: sha256Hex(token), linkExpiresAt: expiresAt }).where(eq(schema.staff.id, s.id));
  await audit(db, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "staff", entityId: s.id, action: "link", diff: { expiresAt: expiresAt.toISOString() } });
  return { link: `https://t.me/${bot}?start=staff_${token}`, expiresAt: expiresAt.toISOString() };
}

export async function unlinkStaff(ctx: StudioCtx, id: string) {
  const s = await staffOf(ctx, id);
  await db.update(schema.staff).set({ telegramId: null, linkedAt: null, linkTokenHash: null, linkExpiresAt: null }).where(eq(schema.staff.id, s.id));
  await audit(db, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "staff", entityId: s.id, action: "unlink" });
  return { ok: true };
}

/* ── webhook: /start staff_<token> ── */
export async function handleStaffStart(update: TgUpdate): Promise<SendMessage | null> {
  const msg = update.message;
  if (!msg?.from || msg.chat.type !== "private") return null;
  const cmd = parseCommand(msg.text);
  const token = cmd?.cmd === "start" ? parseStaffStart(cmd.arg) : undefined;
  if (!token) return null;
  const [s] = await db
    .update(schema.staff)
    .set({ telegramId: msg.from.id, linkedAt: new Date(), linkTokenHash: null, linkExpiresAt: null, telegram: msg.from.username ?? sql`${schema.staff.telegram}` })
    .where(and(eq(schema.staff.linkTokenHash, sha256Hex(token)), gt(schema.staff.linkExpiresAt, new Date()), isNull(schema.staff.deletedAt)))
    .returning({ id: schema.staff.id, name: schema.staff.name, studioId: schema.staff.studioId });
  const base = { chat_id: msg.chat.id, parse_mode: "HTML" as const };
  if (!s) return { ...base, text: "Bu link eskirgan yoki allaqachon ishlatilgan. Studiyadan yangi link soʻrang." };
  const [st] = await db.select({ name: schema.studios.name }).from(schema.studios).where(eq(schema.studios.id, s.studioId));
  await audit(db, { studioId: s.studioId, actorId: null, entity: "staff", entityId: s.id, action: "linked", diff: { username: msg.from.username ?? null } });
  return {
    ...base,
    text: [`Salom, ${escapeHtml(s.name.split(" ")[0])}!`, "", `Endi <b>${escapeHtml(st?.name ?? "studiya")}</b> vazifalari shu yerga keladi: qachon, qayerda, kim bilan.`, "Har vazifani «Tasdiqlayman» bilan tasdiqlang — studiya koʻrib turadi."].join("\n"),
  };
}

/* ── messages ── */
type TaskRow = {
  id: string; studio_id: string; order_id: string | null; studio: string; kind: string; day: string; starts_at: string; ends_at: string | null; place: string | null; note: string | null;
  client: string | null; event_type: string | null;
};
async function loadTask(taskId: string) {
  const { rows } = await db.execute<TaskRow>(sql`
    select t.id, t.studio_id, t.order_id, s.name as studio, t.kind, t.day::text, t.starts_at, t.ends_at, t.place, t.note, o.client_name as client, o.event_type
    from tasks t join studios s on s.id = t.studio_id left join orders o on o.id = t.order_id
    where t.id = ${taskId} and t.deleted_at is null`);
  if (!rows[0]) return null;
  const { rows: crew } = await db.execute<{ id: string; name: string; telegram_id: string | null; confirmed_at: string | null; declined_at: string | null; done_at: string | null }>(sql`
    select s.id, s.name, s.telegram_id, ts.confirmed_at, ts.declined_at, ts.done_at
    from task_staff ts join staff s on s.id = ts.staff_id and s.deleted_at is null where ts.task_id = ${taskId} order by ts.created_at`);
  return { task: rows[0], crew };
}

const time = (t: TaskRow) => (t.ends_at ? `${t.starts_at}–${t.ends_at}` : t.starts_at);
export function taskText(t: TaskRow, crew: { name: string }[], footer?: string) {
  return [
    `🛠 <b>${escapeHtml(kindLabel(t.kind))}</b> · ${escapeHtml(t.studio)}`,
    `📅 ${dayLabel(t.day)} · ${time(t)}`,
    t.place ? `📍 ${escapeHtml(t.place)}` : null,
    t.client ? `👤 ${escapeHtml(t.client)}${t.event_type ? ` · ${escapeHtml(eventLabel(t.event_type).toLowerCase())}` : ""}` : null,
    t.note ? `📝 ${escapeHtml(t.note)}` : null,
    crew.length > 1 ? `👥 ${crew.map((c) => escapeHtml(c.name.split(" ")[0])).join(", ")}` : null,
    footer ? `\n${footer}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}
type Button = { text: string; callback_data: string } | { text: string; url: string };
const sheetRow = (url: string | null): Button[][] => (url ? [[{ text: "📋 Varaqni ochish", url }]] : []);
const askButtons = (taskId: string, sheet: string | null) => ({
  inline_keyboard: [[{ text: "✅ Tasdiqlayman", callback_data: `tk:ok:${taskId}` }, { text: "Bora olmayman", callback_data: `tk:no:${taskId}` }], ...sheetRow(sheet)],
});
const doneButton = (taskId: string, sheet: string | null) => ({ inline_keyboard: [[{ text: "Bajarildi ✓", callback_data: `tk:done:${taskId}` }], ...sheetRow(sheet)] });

/* The order's crew sheet (Tadbir kuni varagʻi) travels with every task of that order — made on first use.
   Telegram refuses non-https URL buttons (the whole message would fail), so a local http SITE_URL leaves
   the button out — unless TELEGRAM_API_BASE points at a test double, which accepts anything. */
const urlButtonsOk = () => SITE_URL.startsWith("https://") || !!process.env.TELEGRAM_API_BASE;
async function sheetUrl(task: Pick<TaskRow, "studio_id" | "order_id">) {
  if (!task.order_id || !urlButtonsOk()) return null;
  try {
    const l = await ensureLink(task.studio_id, task.order_id, "crew", { createdBy: null });
    return `${SITE_URL}${crewPath(l.token)}`;
  } catch (e) {
    console.warn("[staffBot] crew link failed", e);
    return null;
  }
}

/* Send (or re-send) the task to linked crew. `only` limits it to these staff ids (new assignees);
   `pending` skips people who already answered. Returns how many got it. */
export async function notifyTask(taskId: string, opts: { only?: string[]; pending?: boolean } = {}) {
  const bot = botConfig();
  const loaded = await loadTask(taskId);
  if (!bot || !loaded) return { sent: 0, linked: 0 };
  const { task, crew } = loaded;
  const sheet = await sheetUrl(task);
  const targets = crew.filter((c) => c.telegram_id && (!opts.only || opts.only.includes(c.id)) && (!opts.pending || (!c.confirmed_at && !c.declined_at && !c.done_at)));
  let sent = 0;
  for (const c of targets) {
    try {
      await sendWithRetry(bot.token, "sendMessage", { chat_id: Number(c.telegram_id), text: taskText(task, crew), parse_mode: "HTML", reply_markup: askButtons(task.id, sheet) });
      await db.update(schema.taskStaff).set({ notifiedAt: new Date() }).where(and(eq(schema.taskStaff.taskId, task.id), eq(schema.taskStaff.staffId, c.id)));
      sent++;
    } catch (e) {
      // blocked the bot / deleted account: unlink so the panel shows «Ulanmagan» instead of a silent failure
      if (e instanceof TelegramError && e.permanent) await db.update(schema.staff).set({ telegramId: null, linkedAt: null }).where(eq(schema.staff.id, c.id));
      else console.warn("[staffBot] notify failed", c.id, e);
    }
  }
  return { sent, linked: crew.filter((c) => c.telegram_id).length };
}

/* A changed day/time makes earlier answers stale */
export async function resetAnswers(taskId: string) {
  await db.update(schema.taskStaff).set({ notifiedAt: null, confirmedAt: null, declinedAt: null, doneAt: null }).where(eq(schema.taskStaff.taskId, taskId));
}

/* ── webhook: buttons ── */
export async function handleTaskCallback(update: TgUpdate) {
  const cb = update.callback_query;
  const parsed = parseTaskCallback(cb?.data);
  if (!cb || !parsed || !cb.message) return null;
  const bot = botConfig();
  const answer = (text?: string) => (bot ? callTelegram(bot.token, "answerCallbackQuery", { callback_query_id: cb.id, ...(text ? { text } : {}) }, 3000).catch(() => {}) : Promise.resolve());
  const loaded = await loadTask(parsed.taskId);
  const me = loaded?.crew.find((c) => c.telegram_id && Number(c.telegram_id) === cb.from.id);
  if (!loaded || !me) {
    await answer("Bu vazifa endi sizga biriktirilmagan");
    return { method: "editMessageReplyMarkup", chat_id: cb.message.chat.id, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } };
  }
  const { task, crew } = loaded;
  const now = new Date();
  const set =
    parsed.action === "ok" ? { confirmedAt: now, declinedAt: null } : parsed.action === "no" ? { declinedAt: now, confirmedAt: null, doneAt: null } : { doneAt: now, confirmedAt: me.confirmed_at ? new Date(me.confirmed_at) : now };
  await db.update(schema.taskStaff).set(set).where(and(eq(schema.taskStaff.taskId, task.id), eq(schema.taskStaff.staffId, me.id)));
  await audit(db, { studioId: task.studio_id, actorId: null, entity: "task", entityId: task.id, action: parsed.action === "ok" ? "confirm" : parsed.action === "no" ? "decline" : "done", diff: { staffId: me.id, name: me.name } });
  if (parsed.action === "no") await tellTeam(task, me.name).catch((e) => console.warn("[staffBot] tell team failed", e));
  await answer(parsed.action === "ok" ? "Tasdiqlandi" : parsed.action === "no" ? "Studiyaga xabar berildi" : "Rahmat!");
  const footer = parsed.action === "ok" ? "✅ Tasdiqladingiz" : parsed.action === "no" ? "❌ Bora olmasligingizni bildirdingiz — studiyaga xabar berildi" : "✓ Bajarildi. Rahmat!";
  return {
    method: "editMessageText",
    chat_id: cb.message.chat.id,
    message_id: cb.message.message_id,
    text: taskText(task, crew, footer),
    parse_mode: "HTML",
    reply_markup: parsed.action === "ok" ? doneButton(task.id, await sheetUrl(task)) : { inline_keyboard: parsed.action === "done" ? sheetRow(await sheetUrl(task)) : [] },
  };
}

/* A decline reaches the owner and managers (those with reminders on) right away */
async function tellTeam(task: TaskRow, who: string) {
  const bot = botConfig();
  if (!bot) return;
  const { rows } = await db.execute<{ chat: string }>(sql`
    select u.telegram_id::text as chat from studio_members m join users u on u.id = m.user_id
    where m.studio_id = ${task.studio_id} and m.reminders_on and u.telegram_id is not null`);
  const text = `⚠️ <b>${escapeHtml(who)}</b> ${escapeHtml(kindLabel(task.kind).toLowerCase())}ga bora olmaydi — ${dayLabel(task.day)}, ${time(task)}.\nJamoa jadvalida boshqa odam biriktiring.`;
  for (const r of rows) await sendWithRetry(bot.token, "sendMessage", { chat_id: Number(r.chat), text, parse_mode: "HTML" }).catch(() => {});
}

/* ── daily cron: tomorrow's jobs for every linked crew member (declined ones skipped) ── */
export async function staffDigests(date = addDays(todayISO(), 1)) {
  const bot = botConfig();
  if (!bot) return { staff: 0, sent: 0 };
  const { rows } = await db.execute<{
    telegram_id: string; name: string; studio: string; kind: string; starts_at: string; ends_at: string | null; place: string | null; task_id: string; staff_id: string;
    studio_id: string; order_id: string | null; client: string | null;
  }>(sql`
    select s.telegram_id::text, s.name, st.name as studio, t.kind, t.starts_at, t.ends_at, t.place, t.id as task_id, s.id as staff_id,
           t.studio_id, t.order_id, o.client_name as client
    from task_staff ts
    join tasks t on t.id = ts.task_id and t.deleted_at is null
    join staff s on s.id = ts.staff_id and s.deleted_at is null and s.telegram_id is not null
    join studios st on st.id = t.studio_id
    left join orders o on o.id = t.order_id and o.status <> 'cancelled'
    where t.day = ${date} and ts.declined_at is null
    order by s.telegram_id, t.starts_at`);
  const byChat = new Map<string, typeof rows>();
  for (const r of rows) byChat.set(r.telegram_id, [...(byChat.get(r.telegram_id) ?? []), r]);
  let sent = 0;
  for (const [chat, jobs] of byChat) {
    const lines = jobs.map((j) => `• ${j.ends_at ? `${j.starts_at}–${j.ends_at}` : j.starts_at} — <b>${escapeHtml(kindLabel(j.kind))}</b>${j.place ? `, ${escapeHtml(j.place)}` : ""}${new Set(jobs.map((x) => x.studio)).size > 1 ? ` (${escapeHtml(j.studio)})` : ""}`);
    const text = [`Ertaga, ${dayLabel(date)}:`, ...lines, "", "Kechikmang — studiya sizga ishonadi 🌿"].join("\n");
    // one "📋 <client> — varaq" button per event (Figma C2), at most three
    const orders = [...new Map(jobs.filter((j) => j.order_id && j.client).map((j) => [j.order_id!, j])).values()].slice(0, 3);
    const buttons: Button[][] = [];
    for (const j of orders) {
      const url = await sheetUrl({ studio_id: j.studio_id, order_id: j.order_id });
      if (url) buttons.push([{ text: orders.length > 1 ? `📋 ${j.client!.split(" ")[0]} — varaq` : "📋 Varaqni ochish", url }]);
    }
    try {
      await sendWithRetry(bot.token, "sendMessage", { chat_id: Number(chat), text, parse_mode: "HTML", ...(buttons.length ? { reply_markup: { inline_keyboard: buttons } } : {}) });
      sent++;
    } catch (e) {
      if (e instanceof TelegramError && e.permanent) await db.update(schema.staff).set({ telegramId: null, linkedAt: null }).where(inArray(schema.staff.id, jobs.map((j) => j.staff_id)));
    }
  }
  return { staff: byChat.size, sent };
}
