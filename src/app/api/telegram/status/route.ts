/* GET /api/telegram/status — is the bot wired to this site? Needs "Authorization: Bearer <CRON_SECRET>"
   (it calls Telegram and may re-register the webhook, so it is not public). If the webhook points
   elsewhere it re-runs the setup once (idempotent). Used after a token or domain change instead of
   digging through build logs; the daily cron does the same self-heal. */
import type { NextRequest } from "next/server";
import { HttpError, json, route } from "@/server/http";
import { botConfig, cronSecret } from "@/server/telegram/config";
import { botStatus } from "@/server/telegram/setup";
import { verifySecret } from "@/server/telegram/signature";

export const GET = route(async (req: NextRequest) => {
  // Request access first: also keeps this GET out of build-time prerendering (cacheComponents)
  const secret = cronSecret();
  if (!secret) throw new HttpError(503, "cron_disabled", "CRON_SECRET sozlanmagan");
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!verifySecret(given, secret)) throw new HttpError(401, "bad_secret", "Ruxsat yoʻq");

  const cfg = botConfig();
  if (!cfg) {
    return json({ ok: false, configured: false, hint: "TELEGRAM_BOT_TOKEN yoʻq yoki formati notoʻgʻri" }, { status: 503 });
  }
  try {
    const s = await botStatus(cfg);
    return json({ ok: s.webhook.ok, configured: true, ...s });
  } catch (e) {
    const msg = e instanceof Error ? e.message.replace(/bot\d+:[\w-]+/g, "bot***") : String(e);
    return json({ ok: false, configured: true, error: msg }, { status: 502 });
  }
});
