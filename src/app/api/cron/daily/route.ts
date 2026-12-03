/* Vercel Cron, 15:00 UTC = 20:00 Tashkent (vercel.json). Vercel sends
   "Authorization: Bearer <CRON_SECRET>". Sends tomorrow's digest to every studio member;
   empty days get no message. Safe to call by hand with the same header. */
import type { NextRequest } from "next/server";
import { addDays, todayISO } from "@/lib/dates";
import { HttpError, json, route } from "@/server/http";
import { callTelegram, TelegramError } from "@/server/telegram/api";
import { botConfig, cronSecret, panelUrl } from "@/server/telegram/config";
import { loadDigests } from "@/server/telegram/digests";
import { fanOutReminders } from "@/server/telegram/reminders";
import { purgeStaleRows } from "@/server/housekeeping";
import { purgeOrphanFiles } from "@/server/panel/files";
import { staffDigests } from "@/server/panel/staffBot";
import { subscriptionNotices } from "@/server/subscriptions";
import { botStatus } from "@/server/telegram/setup";
import { verifySecret } from "@/server/telegram/signature";

export const maxDuration = 60;

export const GET = route(async (req: NextRequest) => {
  // Request access comes first: with cacheComponents it also keeps this GET out of build-time prerendering
  const auth = req.headers.get("authorization") ?? "";
  const secret = cronSecret();
  if (!secret) throw new HttpError(503, "cron_disabled", "Cron sozlanmagan");
  if (!verifySecret(auth.replace(/^Bearer\s+/i, ""), secret)) throw new HttpError(401, "bad_secret", "Ruxsat yoʻq");

  // Housekeeping first, so it runs even when the bot is not configured
  const purged = await purgeStaleRows().catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));

  const bot = botConfig();
  if (!bot) throw new HttpError(503, "bot_disabled", "Bot sozlanmagan");

  const started = Date.now();
  // Self-heal once a day: a webhook left on an old domain/token is re-registered before sending
  const wiring = await botStatus(bot).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
  if ("repaired" in wiring && wiring.repaired) console.warn("[cron:daily] webhook re-registered", wiring.webhook.url);
  const date = addDays(todayISO(), 1);
  const studios = await loadDigests(date);
  const result = await fanOutReminders(
    studios,
    panelUrl(),
    (msg) => callTelegram(bot.token, "sendMessage", msg),
    (e) => e instanceof TelegramError && e.permanent,
  );

  // Owners hear about the end of their plan 3 and 1 days ahead and the day after it lapsed
  const subscriptions = await subscriptionNotices().catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));

  // Crew: tomorrow's jobs for everyone linked in Jamoa jadvali
  const crew = await staffDigests(date).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));

  // Uploads nobody kept (replaced logo, a form closed without saving) — after a day
  const filesPurged = await purgeOrphanFiles().catch((e) => (console.warn("[cron:daily] purge failed", e), -1));

  console.info("[cron:daily]", date, JSON.stringify(result), JSON.stringify(subscriptions), JSON.stringify(crew), "files", filesPurged, "purged", JSON.stringify(purged));
  return json({ ok: true, date, ...result, subscriptions, crew, filesPurged, purged, ms: Date.now() - started });
});
