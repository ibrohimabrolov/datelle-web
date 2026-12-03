# Floreal — loyiha konteksti (handoff)

> Yangi chatda shu fayldan boshlang. Oxirgi yangilanish: 2026-12-03 (v1.1). Tarix va sanali qarorlar — **`docs/CHANGELOG.md`**.
> Jonli: **https://floreal.uz** — studiyalar uchun landing (UZ `/`, RU `/ru`), panel `/panel` (Telegram Mini App + desktop), admin `/admin`. Kod: `github.com/ibrohimabrolov/datelle-web` (private).

## 1. Mahsulot

**Floreal** (eski nomlari: Chaman, Calla, Datelle) — Toshkentdagi **dekor studiyalari va floristlar uchun ichki tizim (CRM)**: kalendar va bandlik, soʻrovlar (sanani ushlash), buyurtmalar, smeta (pozitsiyalar), avans va qoldiq, egasi uchun Dashboard, xarajatlar, rekvizit, jamoa jadvali, Telegram bot (kirish, eslatmalar, forward → buyurtma, smeta PDF). Studiya oʻzi yuboradigan ikkita ochiq sahifa bor: **mijozga taklif** (`/taklif/…`, ru `/kp/…` — nima kiradi, narx, avans, «Qabul qilaman») va **ekipaj varagʻi** (`/ekipaj/…` — tadbir kuni manzil, vaqtlar, olib boriladigan narsalar, jamoa). Mijoz akkaunti yoʻq — havola token bilan. Ibrohim Abrolovning shaxsiy startapi.

- **Pul modeli:** pul studiyadan — obuna. 299 000 soʻm/oy (3 foydalanuvchi, qoʻshimchasi 49 000) yoki 2 990 000/yil; har studiyaga **birinchi oy bepul** (trial 30 kun). Toʻlov qoʻlda: admin `/admin/floreal` da yozadi. Obuna tugasa hozircha hech narsa yopilmaydi (audit 11 — qaror kutilmoqda).
- **Rollar:** egasi (owner), menejer (manager); xodimlar (ekipaj) ilovaga kirmaydi, botga ulanishi mumkin.
- **Til:** interfeys oʻzbekcha (lotin); landing — uz + ru. Toshkent vaqti UTC+5.
- Mahsulot rejasi: Project'da `claude/Floreal-MVP-SCOPE.md`, texnik dizayn: `claude/Floreal-STUDIO-TECH.md`; reja va holat: `docs/studio/IMPLEMENTATION-PLAN.md`, bot: `docs/studio/TELEGRAM.md`.
- **Marketplace** (mijozlar sana boʻyicha studiya bron qiladigan sayt) 2026-11-19 da muzlatildi, 2026-12-03 da koddan olib tashlandi — kodi `archive/marketplace-v1` branch'ida, jadvallari bazada (CHANGELOG).

**Brend:** `src/config/brand.ts` — bitta joyda. Domen `floreal.uz`, bot **`@floreal_uz_bot`**, Telegram kanal **`@floreal_uzz`**, support — Ibrohimning shaxsiy `@abrolovv`, Instagram `@floreal.uz` (hali roʻyxatdan oʻtmagan). Brend rangi `#1E5A45`, logo accent `#E9806A`.

---

## 2. Hisoblar va manzillar

| Nima | Qayerda |
|---|---|
| Kod | GitHub `ibrohimabrolov/datelle-web` (private; `floreal-web` ga rename hali qilinmagan). Claude GitHub App oʻrnatilgan — push ishlaydi. `main` himoyalangan: faqat CI (`checks`, `integration`) yashil boʻlsa |
| Hosting | Vercel, jamoa `abrolov`, loyiha `floreal-web`, **Hobby** tarifi |
| Production | `main` branch → **https://floreal.uz** (har push avtomatik deploy; `www` va eski `*.vercel.app` → 308) |
| Preview | boshqa branch'lar → `floreal-web-git-<branch>-abrolov.vercel.app` — **Vercel login ortida**, Claude ocha olmaydi |
| Baza | Neon, `neon-aero-anchor` (Vercel → Storage), Free plan, Frankfurt |
| Admin | https://floreal.uz/admin (→ `/admin/floreal`, obuna) · parol Vercel env'da (`ADMIN_PASSWORD`) |
| Dizayn | Figma `figma.com/design/VfrwfbjWNNyA5BombIor7z/Chaman` — Home frame `240:247`, Admin sahifasi `268:4567`. Floreal — **alohida fayl** `figma.com/design/XNmqL3kbnh0lPpzO6ZQKUR` (Projects team): Cover · 📝 UX audit · Foundations · 💠 Icons (845 ta ikon set × 6 style; ishlatilgan style — **Filled**, chevron/search va nofaol nav ikonlari — Line; Filled va Line variantlar `icon/default` tokeniga bogʻlangan) · Components (14 set + Avatar, Toast; eski Icon/* oʻchirildi, hammasi 💠 Icons'ga swap qilindi; native qatlam: Toggle, Selection (Checkbox/Radio), ListRow, Alert, SearchField, SheetHeader, Dialog, Keyboard/NumPad, System/StatusBar, System/HomeIndicator, Telegram/Header; Button'da Destructive, Segment'da Count) · Mobile (42 ekran, 6 flow; har seksiya tepasida `Docs/Section Header`, screen'lar 100px pastda) · Desktop (7 asosiy + 18 holat). **Tokenlar:** Primitives 97 (neutral, green, amber, red, blue, violet, rose, teal + alpha) · Color 117 (Light + Dark: control, keyboard, bg, text, border, brand, icon, status ×4, state, day, money, event, chart) · Spacing 11 · Radius 5 · Typography 20 (text style'larga bogʻlangan) · Size 17 · Layout 8 (Mobile/Desktop). 2026-11-11 |

**Vercel environment variables** (Production + Preview `backend`):

| Key | Qiymat / manba |
|---|---|
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` (+ boshqa `DATABASE_*`) | Neon integratsiyasi avtomatik qoʻygan (prefix `DATABASE`) |
| `ADMIN_PASSWORD` | Ibrohim qoʻygan oddiy demo parol — **real ishga tushirishdan oldin almashtirish** |
| `SMS_PROVIDER` | endi ishlatilmaydi (marketplace bilan ketdi) — Vercel'dan oʻchirsa boʻladi |
| `OTP_PEPPER` | admin cookie imzosiga qoʻshiladigan sir (ixtiyoriy, uzun tasodifiy satr tavsiya) |
| `TELEGRAM_BOT_TOKEN`, `CRON_SECRET`, `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` (+ ixtiyoriy `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_MINIAPP_URL`) | *(Floreal bot)* — Ibrohim Production'ga qoʻydi (2026-11-14, eski `@datelle_bot`). 2026-11-18 dan: yangi bot `@floreal_uz_bot` token'i + username shu env'larga, BotFather `/setdomain` → floreal.uz. Ixtiyoriy `SITE_URL` — sayt manzilini qoʻlda belgilash. Yoʻq boʻlsa bot/cron 503, build oʻtkazib yuboradi — `docs/studio/TELEGRAM.md` |

---

## 3. Texnik stek

- **Next.js 16.4.5** (App Router, `src/`, `cacheComponents: true`), React 19.3, Tailwind v4, TypeScript.
  - `AGENTS.md`: kod yozishdan oldin `node_modules/next/dist/docs/` ni oʻqish — Next 16 API'lari eskidan farq qiladi.
  - URL maʼlumoti (`useSearchParams`, `usePathname`, `params`, `cookies`) **Suspense ichida** boʻlishi shart, aks holda build yiqiladi.
  - Global tiplar: `PageProps<'/route'>`, `LayoutProps`, `RouteContext<'/api/...'>` (`npx next typegen` bilan yangilanadi).
  - Route handler'larda `unstable_rethrow` (bizning `route()` oʻramida bor).
- **Backend:** monolit — Next route handlers + **Postgres 16** + **Drizzle ORM 0.45** (`casing: snake_case`), `pg`, `zod 4`, `server-only`.
- **Testlar:** `node:test` + `tsx`; Playwright (Chromium muhitda oʻrnatilgan) + `@axe-core/playwright`. CI — GitHub Actions (`.github/workflows/ci.yml`).
- **Root layout'lar:** ikkita — `app/(uz)` (landing `/`, panel, admin, maxfiylik) va `app/(ru)` (`/ru`); server HTML'da toʻgʻri `<html lang>`. Moslanmagan URL → `app/global-not-found.tsx` (`experimental.globalNotFound`).
- **CSS:** har sahifada faqat `components/root/base.css` (Tailwind preflight). Landing — `components/landing/landing.css`, panel — `studio/tokens.css` + `app/(uz)/panel/studio.css`, eski DS (`components/content/legacy.css`) — faqat admin va maxfiylik. CSS modullari ishlamaydi (turbopack Tailwind qoidasi `*.css` ni global qiladi) — prefiksli global klasslar.

### Muhim tamoyillar
- Statik shell + klientda `/api/*` dan maʼlumot (skeleton bilan). `useToday()` SSR'da `null` — statik HTML'ga sana "yopishib qolmasin".
- Sanalar — ISO string, Toshkent UTC+5 (`src/lib/dates.ts`).
- Pul — butun soʻm (`bigint`).
- Xatolar formati: `{ error: { code, message, fields? } }`, xabarlar oʻzbekcha (foydalanuvchiga koʻrinadi).
- CSRF: mutatsiyalar faqat `application/json` + oʻz `Origin`.
- Rate limit Postgres'da (fixed window) — serverless'da ham ishlaydi.

---

## 4. Repo tuzilishi

```
src/
  app/
    (uz)/              # root layout lang=uz: (landing)/ `/`, (site)/maxfiylik, panel/, admin/ (/admin → /admin/floreal)
    (ru)/ru/           # root layout lang=ru: `/ru`
    api/               # health, panel/*, admin/*, telegram/*, cron/daily
    global-not-found.tsx
  components/          # landing/, studio/, admin/, content/ (SiteChrome, legacy.css), root/ (RootDocument, base.css, 404), ui/
  lib/                 # dates.ts, text.ts, api.ts (useApi, cachedGet, useToday), studio/*
  server/              # db/, http.ts, ids.ts (UUID_RE, sha256Hex), phone.ts, ratelimit.ts, admin.ts, housekeeping.ts, subscriptions.ts, panel/*, telegram/*, pdf/*
  config/              # brand.ts, site.ts
drizzle/               # SQL migratsiyalar
scripts/predeploy.ts   # Vercel build oldidan: migratsiyalar
tests/                 # unit/telegram/studio (npm test), api.test.ts, panel.test.ts
BACKEND.md             # backend: env, test, deploy, panel API jadvali
```

Panel kodi: `src/app/(uz)/panel/` (layout + `(app)` shell, `kirish`, `onboarding`, `taklif`), `src/components/studio/` (PanelProvider, Shell, Fields, KpiTile, StateBlock, icons, screens/*), `src/server/panel/` (auth, service, orders, expenses, props, schedule, …), `src/server/telegram/` (bot), `src/app/api/panel/*`, `/api/telegram/webhook`, `/api/cron/daily`; dizayn tizimi `src/studio/tokens.css` + `src/app/(uz)/panel/studio.css`. API jadvali — `BACKEND.md` oxirida.

---

## 5. Maʼlumotlar modeli (qisqa)

`src/server/db/schema.ts`. Floreal: `users` (Telegram ID, ism, username, rasm) · `sessions` (faqat sha256; `scope = panel`, cookie `dt_panel`) · `studios` · `studio_members` · `studio_invites` · `studio_days` · `orders` (status `active|done|cancelled|inquiry`; soʻrov maydonlari `source`, `source_note`, `hold_until`, `lost_at`, `lost_reason`, `converted_at`; `deposit` — taklifdagi avans) · `order_items` (smeta qatorlari; bor boʻlsa `orders.total` = ularning yigʻindisi) · `order_links` (ochiq havolalar: `offer` | `crew`, bitta jonli havola, token 128 bit, `meta` — ekipaj belgilari) · `order_payments` · `order_drafts` · `studio_events` (audit) · `expenses` · `props` / `prop_bookings` / `prop_fixes` · `staff` / `tasks` / `task_staff` · `subscription_payments` · `files` (rasm baytlari) · `panel_logins` · `rate_limits`. Marketplace jadvallari (`vendors`, `packages`, `vendor_days`, `requests`, `request_events`, `partner_applications`, `leads`, `otp_codes`) — ishlatilmaydi, zaxiradan keyin oʻchiriladi. Batafsil panel API — `BACKEND.md`.

---

## 6. API

Panel API toʻliq jadvali — `BACKEND.md`. Sayt darajasida:

| Method | Path | Auth |
|---|---|---|
| GET | `/api/health` | — |
| GET | `/api/telegram/status` | `Bearer CRON_SECRET` |
| GET | `/api/cron/daily` | `Bearer CRON_SECRET` |
| POST | `/api/admin/login` `{password}` (5 urinish / 15 daq / IP) · `/api/admin/logout` | — |
| GET | `/api/admin/me` · `/api/admin/floreal` (+ `/:id/payments`, …) | admin |
| GET (sahifa) | `/taklif/:token` · `/kp/:token` · `/ekipaj/:token` | token (noindex, no-referrer) |
| POST | `/api/offer/:token/accept` · `/api/crew/:token/check` `{key,on}` · `/api/crew/:token/done` | token + Origin, IP limit |

---

## 7. Admin panel (`/admin`)

- Kirish: bitta umumiy parol (`ADMIN_PASSWORD`), stateless HMAC cookie `dt_admin` (7 kun). Parol almashsa — hamma chiqib ketadi. Env boʻsh boʻlsa admin oʻchiq.
- Yagona boʻlim — **Floreal obuna** (`/admin/floreal`; `/admin` shu yerga yoʻnaltiradi). Marketplace boʻlimlari (Umumiy, Soʻrovlar, Studiyalar, Arizalar, Lidlar) 2026-12-03 da olib tashlandi.

---

## 8. Ish jarayoni (yangi chatda Claude uchun)

1. Repo'ni sessiyaga ulash (`add_repo` → `ibrohimabrolov/datelle-web`, `access: push`) va clone qilish.
2. `npm install`. Lokal Postgres 16: klasterni ishga tushirish, `floreal/floreal` user, `floreal` va `floreal_test` bazalar.
3. `.env.local`:
   ```
   DATABASE_URL=postgresql://floreal:floreal@localhost:5432/floreal
   ADMIN_PASSWORD=local-admin
   ```
4. `npm run db:deploy` (migratsiyalar) → `npm run dev` yoki `npm run build && PORT=3100 npm start`.
5. Tekshirish: `npx tsc --noEmit`, `npx eslint`, `npm test`, server ishlab turganda `npm run test:api` va `npm run test:panel` (server env — `BACKEND.md` → Tests).
6. **CI** (2026-12-03, `.github/workflows/ci.yml`): har PR va `main` push'da GitHub Actions — `checks` (typegen, tsc, eslint, unit) va `integration` (Postgres 16 service, migratsiya, `next build`, `next start`, `test:api` + `test:panel`). PR'ni faqat ikkala job yashil boʻlsa merge qilish; holati: `gh api repos/ibrohimabrolov/datelle-web/commits/<sha>/check-runs`.
7. Yangi ish → alohida branch'da, tekshirilgach `main`ga. **`main`ga push = jonli saytga chiqadi.** 2026-11-16 dan Ibrohim ruxsati bilan Claude PR'ni oʻzi merge qiladi (`gh api -X PUT …/pulls/N/merge`) — faqat CI yashil va Vercel preview `success` boʻlganda; merge'dan keyin production deploy va `/api/health` tekshiriladi. Neon Free: 10 branch limiti — merge qilingan PR'ning `preview/…` branch'ini oʻchirish kerak (Claude eslatadi).
8. Jonli tekshiruv: `https://floreal.uz/api/health` → `{"db":"up"}`; deploy holati: `gh api repos/ibrohimabrolov/datelle-web/commits/<sha>/statuses`. Bu sessiya shell'idan floreal.uz ga soʻrov oʻtmaydi — sahifalarni WebFetch bilan (API'lar robots tufayli yopiq).
9. Sxema oʻzgarsa: `schema.ts` → `npm run db:generate` → yangi `drizzle/*.sql` commit qilinadi; Vercel build uni avtomatik qoʻllaydi.

**Muhit tuzoqlari:**
- `pkill -f next` shell'ning oʻzini oʻldiradi — PID boʻyicha oʻldirish.
- Konteyner qayta ishga tushsa Postgres oʻchib qoladi — `pg_ctlcluster 16 main start`.
- Build'da Google Fonts yuklanmaydi (tarmoq) — lokal build uchun vaqtincha `next/font/local` ga almashtirib, keyin qaytarish; CI va Vercel'da muammo yoʻq.
- Git tag push qilib boʻlmaydi (proxy 403) — arxiv uchun branch ishlatiladi.
- Shu fayl ikki joyda: repo (`docs/PROJECT_CONTEXT.md`) va Project (`claude/PROJECT_CONTEXT.md`) — ikkalasini birga yangilash. Sanali yozuvlar — **`docs/CHANGELOG.md`** oxiriga, bu yerga emas.

---

## 9. Asosiy qarorlar (qisqa; toʻliq jurnal — `docs/CHANGELOG.md`)

- Kod — Next.js, Figma bilan 1:1; dizayn tizimi Figma `XNmqL3kbnh0lPpzO6ZQKUR` (2-boʻlim).
- Hosting Vercel, baza Neon — hozircha; real mijoz maʼlumotidan oldin Oʻzbekistondagi provayderga koʻchirish (10-boʻlim).
- Floreal — faqat ichki tizim, mijoz tomoni yoʻq (2026-11-11); pul — studiya obunasi, birinchi oy bepul (2026-11-19).
- Kirish faqat Telegram orqali: Mini App initData, desktop'da bot tasdiqlashi (2026-11-22).
- `floreal.uz` = landing (2026-11-19); marketplace olib tashlandi (2026-12-03).
- Xavfsizlik: CSRF (JSON + Origin), xavfsizlik header'lari `next.config.ts` da, `/api/telegram/status` va cron — `Bearer CRON_SECRET`, tenancy `requireStudio` (begona studiya → 404).
- Ish tartibi: har ish alohida branch → PR → CI yashil → Claude merge qiladi (Ibrohim ruxsati, 2026-11-16) → jonli tekshiruv.

---

## 10. Ochiq masalalar va keyingi qadamlar

1. **Maʼlumotlar joylashuvi** — birinchi studiya real mijoz maʼlumotini kiritishidan **oldin** bazani Oʻzbekistondagi provayderga koʻchirish (shaxsiy maʼlumotlar qonuni). Yurist bilan: maxfiylik siyosati matni (`/maxfiylik` — hozir «loyiha»).
2. **Vercel Hobby → Pro** — Hobby tijoriy foydalanishga ruxsat bermaydi; birinchi pullik studiyadan oldin.
3. **Demolar / sotuv** — v1.1 (smeta → taklif, soʻrovlar + sanani ushlash, ekipaj varagʻi) **kodda va jonli** (PR #67–#69). Figma: `🧪 v1.1 · Konseptlar`. Keyingi kandidatlar: Payme/Click taklif sahifasida (Ibrohim: keyinroq), ekipajdan rasm yuklash, mijoz namunalari (rasmlar), Dashboard'da soʻrov → buyurtma konversiyasi, botga forward → «Soʻrov qilib saqlash».
4. **Audit qolgan bandlari** (claude.ai artifact «Floreal web — kod auditi»): admin kirishi — shaxsiy akkaunt yoki Telegram + ruxsat roʻyxati (7); rasmlar Vercel Blob / S3 ga (8, ~50 studiyada); kunlik cron'ni boʻlish va qayta yuborishdan himoya (9, ~150 studiyada); obuna tugasa nima yopiladi (11, qaror).
5. **Marketplace jadvallarini bazadan oʻchirish** — Neon zaxirasidan keyin alohida migratsiya.
6. **Brend akkauntlari** — Instagram `@floreal.uz`; GitHub repo `datelle-web` → `floreal-web` rename (Settings → Rename, Ibrohim qiladi); Vercel'dan ishlatilmaydigan `SMS_PROVIDER` env'ni oʻchirish.
7. **Mobile UI** — desktop paritet ekranlari Figma'da tayyor (Koʻproq tab, Xarajatlar, Rekvizit, Jamoa jadvali mobile), kodi qilinmagan.

---

## 11. Ibrohim bilan ishlash

- Senior product/UI dizayner; **kod, deploy, GitHub, server boʻyicha kuchli emas** — texnik qadamlarni oddiy tilda, "qayerni bosish" darajasida tushuntirish (Vercel/Neon ekranlarini skrinshot qilib yuboradi).
- Javob: **oʻzbekcha**, dizayn/texnik atamalar inglizcha. Qisqa, aniq, fikr bilan; zaif yoʻnalishda eʼtiroz bildirish. Roʻyxat-variantlar faqat soʻralganda.
- Dizayn standarti: minimal, yuqori kontrast, 8pt ritm, semantik tokenlar, WCAG AA; aniq qiymatlar (px, hex, weight).
- Sir (parol, kalit) chatga yozilmaydi — Vercel env'ga oʻzi qoʻyadi.
