# Floreal — web

Dekor studiyalari va floristlar uchun CRM: landing (`/`, `/ru`), studiya paneli (`/panel`, Telegram Mini App + bot), admin (`/admin`).
Next.js 16 · React 19 · TypeScript · Drizzle + Postgres.

```bash
npm install
cp .env.example .env.local   # DATABASE_URL va boshqalar
npm run db:deploy            # migratsiyalar
npm run dev                  # http://localhost:3000
```

Loyiha konteksti (yangi chat uchun boshlash nuqtasi): **[docs/PROJECT_CONTEXT.md](./docs/PROJECT_CONTEXT.md)** · tarix va qarorlar: **[docs/CHANGELOG.md](./docs/CHANGELOG.md)**

Backend (Postgres, API, auth, admin): **[BACKEND.md](./BACKEND.md)**

- `src/app/(landing)`, `src/app/ru`, `src/components/landing` — landing
- `src/app/panel`, `src/components/studio`, `src/server/panel`, `src/lib/studio` — studiya paneli
- `src/server/telegram` — bot, webhook, eslatmalar
- `src/app/admin`, `src/components/admin` — admin (obuna)
- `src/config/brand.ts` — brend nomi va havolalar (bir joyda)
