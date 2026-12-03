# Floreal — backend

Monolith: Next.js 16 route handlers + Postgres 16 + Drizzle ORM. One repo, one deploy (Vercel + Neon).
What runs: the studio panel (`/panel`, Telegram Mini App + bot), the landing (`/`, `/ru`), `/maxfiylik` and the admin (`/admin` → subscriptions).
The client marketplace was removed on 2026-12-03; its code is on branch `archive/marketplace-v1`. Its tables (`vendors`, `packages`, `vendor_days`, `requests`, `request_events`, `partner_applications`, `leads`, `otp_codes`) are still in the schema and database — dropping them is a separate migration after a backup.

## Run locally

```bash
# Postgres 16 running locally, then:
cp .env.example .env.local        # set DATABASE_URL, ADMIN_PASSWORD
npm install
npm run db:deploy                 # apply drizzle/*.sql
npm run dev
```

## Tests

CI (`.github/workflows/ci.yml`) runs all of these on every PR and push to `main`.

```bash
npx next typegen && npx tsc --noEmit && npx eslint
npm test                          # unit: dates, phone, order parsing, Telegram, studio rules
# integration — against a running server (`npm run build && PORT=3100 npm start`) started with:
#   PANEL_DEV_LOGIN=1 TELEGRAM_BOT_TOKEN=7000000001:AAtest_token_for_local_integration_only
#   CRON_SECRET=cron_test_secret_1234567890 TELEGRAM_API_BASE=http://127.0.0.1:3199
#   NEXT_PUBLIC_TELEGRAM_BOT_USERNAME=floreal_uz_bot
npm run test:api                  # site: health, headers, removed routes, admin sign-in
npm run test:panel                # studio panel, bot, cron, subscriptions
```

## Environment

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (`DATABASE_URL_UNPOOLED` is used for migrations when Neon provides it) |
| `DB_POOL_MAX` | pool size per instance (default 5) |
| `ADMIN_PASSWORD` | password for `/admin`; empty = admin disabled. Changing it logs every admin out |
| `OTP_PEPPER` | secret mixed into the admin cookie signature |
| `TELEGRAM_BOT_TOKEN`, `CRON_SECRET`, `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`, … | bot and cron — see `.env.example` and `docs/studio/TELEGRAM.md` |

## Deploy

`package.json → vercel-build` runs `scripts/predeploy.ts` (applies `drizzle/*.sql`), `scripts/telegram-setup.ts`, then `next build`. Without `DATABASE_URL` the migration step is skipped and the site still builds.

## Admin (`/admin`)

Password login (`ADMIN_PASSWORD`), stateless HMAC cookie `dt_admin` (httpOnly, 7 days), 5 attempts per IP per 15 min. One section: **Floreal obuna** (`/admin/floreal`) — studios, subscription payments, free periods.
Shared password is a v1 shortcut; per-person accounts are on the audit list.

## Conventions

Errors: `{ error: { code, message, fields? } }` — messages are user-facing Uzbek. Mutations require `content-type: application/json` and a same-site `Origin` (CSRF). Security headers live in `next.config.ts`.

## Floreal (`/panel`, `/api/panel/*`)

Internal tool for studios — separate tables (`studios`, `studio_members`, `studio_invites`, `studio_days`, `orders`, `order_payments`, `studio_events`), separate session (`dt_panel`, `sessions.scope = 'panel'`). Plan and status: `docs/studio/IMPLEMENTATION-PLAN.md`, bot: `docs/studio/TELEGRAM.md`.

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/panel/auth/config` | — | `{ botId, botUsername, devLogin }` for the Kirish screen |
| POST | `/api/panel/auth/telegram` `{initData}` | — | Mini App; HMAC("WebAppData", token), ≤ 24 h; 60/h/IP |
| POST | `/api/panel/auth/widget` | — | desktop Login Widget payload; SHA256(token) |
| POST | `/api/panel/auth/bot` | — | desktop bot sign-in: opens a 5-min request, sets `dt_login`; returns `start`, `code`, `url` |
| POST | `/api/panel/auth/bot/poll` | `dt_login` | `pending` / `declined` / `expired` / `missing`, or `approved` + session cookie (once) |
| POST | `/api/panel/auth/dev` `{id, firstName?}` | — | only with `PANEL_DEV_LOGIN=1` and never on Vercel |
| POST | `/api/panel/auth/logout` | cookie | deletes the session row |
| GET | `/api/panel/me` | cookie | user + studios with role |
| POST | `/api/panel/onboarding` `{name, category, dailyCapacity}` | cookie | creates studio + owner; 409 if the user already owns one |
| GET | `/api/panel/calendar?month=YYYY-MM` | member | days with data: status, load, reason/note, orders with balance; summary |
| PUT | `/api/panel/days/:date` `{blocked, reason?, note?}` | member | close needs a reason (tamir/dam/shaxsiy/boshqa), today…+730; `warnings: ["has_orders"]` |
| GET / POST | `/api/panel/orders` | member | list `?view=inquiries|upcoming|debt|past|cancelled|lost&q&sort&dir&page` (counts incl. holds) · create `{client…, total, advance?, source?, sourceNote?, inquiry?: {holdDays}}` → `warnings` |
| GET / PATCH | `/api/panel/orders/:id` | member | detail with payments, paid, balance · edit (audit diff) |
| POST | `/api/panel/orders/:id/status` `{to}` | member | active→done/cancelled, done/cancelled→active |
| POST | `/api/panel/orders/:id/payments` | member | `{amount, method, paidOn?}`; `overpaid` warning |
| GET | `/api/panel/orders/:id/events` | member | history (order + its payments) |
| POST · PATCH/DELETE | `/api/panel/orders/:id/items` · `/items/:itemId` | member | smeta lines `{title, detail?, qty, unitPrice}`; total = Σ lines while any exist |
| POST / DELETE | `/api/panel/orders/:id/offer` `{lang}` | member | client offer link (one live, reused) / revoke |
| POST / DELETE | `/api/panel/orders/:id/crew` | member | crew day-of sheet link / revoke (orders only) |
| POST | `/api/panel/orders/:id/hold` `{days 0–14}` | member | lead date hold (0 = release); `capacity_exceeded` warning |
| POST / DELETE | `/api/panel/orders/:id/lost` `{reason?}` | member | lead lost (frees date, closes offer) / reopen |
| POST | `/api/panel/orders/:id/convert` `{amount, method, paidOn?}` | member | lead → active order, avans = first payment |
| DELETE | `/api/panel/payments/:id` | owner (manager: own, ≤10 min) | soft delete |
| GET / PATCH | `/api/panel/studio` | member · owner | details + plan/trial · edit `{name?, category?, dailyCapacity?}` (audit diff) |
| GET | `/api/panel/members` | owner | members with role, last seen, `isYou` |
| DELETE | `/api/panel/members/:userId` | owner | 409 for self / owner; ends their access at once |
| PATCH | `/api/panel/members/me` `{remindersOn}` | member | own evening reminder |
| GET / POST | `/api/panel/invites` | owner | active invites · new one-time link (7 days, 30/day/studio); only sha256 stored |
| DELETE | `/api/panel/invites/:id` | owner | revoke |
| GET | `/api/panel/invites/preview?t=` | cookie | `{studio, inviter, role, status: ok/used/expired/member}`; 404 unknown |
| POST | `/api/panel/invites/accept` `{token}` | cookie | atomic claim → manager; 410 `invite_used` / `invite_expired`; returns me + `studioId` |
| GET | `/api/panel/summary` | member | `{counts: {debt, active}}` |
| GET | `/api/panel/dashboard` | owner | month received + same-period delta, debt (overdue, top 5), next 7, next 30, revenue weeks/months/years, setup flags |
| POST | `/api/telegram/webhook` | secret header | bot updates |
| GET | `/api/cron/daily` | `Bearer CRON_SECRET` | 20:00 Tashkent reminders |
| GET | `/api/telegram/status` | `Bearer CRON_SECRET` | bot/webhook wiring; re-registers the webhook if it points elsewhere |
