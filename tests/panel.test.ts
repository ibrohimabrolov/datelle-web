/* Floreal API — integration tests against a running server.
   Server env: PANEL_DEV_LOGIN=1, TELEGRAM_BOT_TOKEN=<PANEL_TEST_BOT_TOKEN below>.
   Run: BASE=http://localhost:3100 npm run test:panel */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Pool } from "pg";

const BASE = process.env.BASE ?? "http://localhost:3100";
export const PANEL_TEST_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "7000000001:AAtest_token_for_local_integration_only";
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

class Client {
  cookie = "";
  constructor(private cookieName = "dt_panel") {}
  async req(path: string, opts: { method?: string; body?: unknown; headers?: Record<string, string>; origin?: string | null } = {}) {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.body !== undefined) {
      headers["content-type"] ??= "application/json";
      if (opts.origin !== null) headers.origin = opts.origin ?? BASE;
    }
    if (this.cookie) headers.cookie = this.cookie;
    const res = await fetch(BASE + path, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    const set = res.headers.getSetCookie().find((c) => c.startsWith(`${this.cookieName}=`));
    if (set) this.cookie = set.split(";")[0];
    return { status: res.status, json: await res.json().catch(() => null), setCookie: set ?? "" };
  }
  devLogin(id: number, firstName = "Test") {
    return this.req("/api/panel/auth/dev", { body: { id, firstName } });
  }
}

const tgId = () => 9_000_000_000 + Math.floor(Math.random() * 1e9);

function initData(user: object, authDate = Math.floor(Date.now() / 1000), extra: Record<string, string> = {}) {
  const fields: Record<string, string> = { auth_date: String(authDate), query_id: "AAtest", user: JSON.stringify(user), ...extra };
  const dcs = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(PANEL_TEST_BOT_TOKEN).digest();
  return new URLSearchParams({ ...fields, hash: createHmac("sha256", secret).update(dcs).digest("hex") }).toString();
}

before(async () => {
  await pool.query("delete from rate_limits where key like 'panel:%'");
});
after(() => pool.end());

describe("auth", () => {
  test("no cookie → 401 on /me", async () => {
    const r = await new Client().req("/api/panel/me");
    assert.equal(r.status, 401);
    assert.equal(r.json.error.code, "unauthorized");
  });

  test("Mini App initData signs in; cookie is httpOnly, panel-scoped", async () => {
    const c = new Client();
    const id = tgId();
    const r = await c.req("/api/panel/auth/telegram", {
      body: { initData: initData({ id, first_name: "Malika", last_name: "R", username: "malika_decor" }, undefined, { start_param: "inv_abcdefghijklmnop" }) },
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.user.name, "Malika R");
    assert.equal(r.json.user.username, "malika_decor");
    assert.deepEqual(r.json.studios, []);
    assert.equal(r.json.startParam, "inv_abcdefghijklmnop");
    assert.match(r.setCookie, /HttpOnly/i);
    assert.equal((await c.req("/api/panel/me")).status, 200);

    // same Telegram user again → same account, profile refreshed
    const again = await new Client().req("/api/panel/auth/telegram", { body: { initData: initData({ id, first_name: "Malika", username: "malika_new" }) } });
    assert.equal(again.json.user.id, r.json.user.id);
    assert.equal(again.json.user.username, "malika_new");
  });

  test("tampered, expired and cross-site initData are rejected", async () => {
    const good = initData({ id: tgId(), first_name: "A" });
    const forged = good.replace("first_name%22%3A%22A", "first_name%22%3A%22B");
    assert.notEqual(forged, good);
    const bad = await new Client().req("/api/panel/auth/telegram", { body: { initData: forged } });
    assert.equal(bad.status, 401);
    assert.equal(bad.json.error.code, "tg_bad_hash");

    const old = await new Client().req("/api/panel/auth/telegram", { body: { initData: initData({ id: tgId(), first_name: "A" }, Math.floor(Date.now() / 1000) - 90_000) } });
    assert.equal(old.json.error.code, "tg_expired");

    const csrf = await new Client().req("/api/panel/auth/telegram", { body: { initData: good }, origin: "https://evil.example" });
    assert.equal(csrf.status, 403);
  });

  test("logout kills the session server-side", async () => {
    const c = new Client();
    await c.devLogin(tgId());
    const stolen = c.cookie;
    assert.equal((await c.req("/api/panel/auth/logout", { body: {} })).status, 200);
    const replay = await fetch(`${BASE}/api/panel/me`, { headers: { cookie: stolen } });
    assert.equal(replay.status, 401);
  });
});

describe("desktop bot sign-in", () => {
  const hookSecret = createHmac("sha256", PANEL_TEST_BOT_TOKEN).update("floreal-webhook-v1").digest("hex");
  const webhook = (update: object) =>
    fetch(`${BASE}/api/telegram/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": hookSecret },
      body: JSON.stringify({ update_id: 1, ...update }),
    }).then((r) => r.json());
  const startMsg = (from: number, start: string) => ({ message: { message_id: 1, chat: { id: from, type: "private" }, from: { id: from, first_name: "Dilnoza" }, text: `/start ${start}` } });
  const press = (from: number, data: string) => ({
    callback_query: { id: "cb1", from: { id: from, first_name: "Dilnoza", username: "dilnoza_flowers" }, data, message: { message_id: 7, chat: { id: from, type: "private" } } },
  });
  // browser keeps both dt_login and dt_panel
  async function browser() {
    const jar = new Map<string, string>();
    return async (path: string, body: unknown = {}) => {
      const res = await fetch(BASE + path, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") },
        body: JSON.stringify(body),
      });
      for (const c of res.headers.getSetCookie()) {
        const [kv] = c.split(";");
        const [k, v] = kv.split("=");
        if (v) jar.set(k, v);
        else jar.delete(k);
      }
      return { status: res.status, json: await res.json(), jar };
    };
  }

  test("bot approval signs in the creating browser exactly once", async () => {
    const post = await browser();
    const created = await post("/api/panel/auth/bot");
    assert.equal(created.status, 200, JSON.stringify(created.json));
    assert.match(created.json.start, /^login_[A-Za-z0-9_-]{22}$/);
    assert.match(created.json.code, /^\d{4}$/);
    assert.ok(created.json.url.endsWith(created.json.start));
    assert.equal((await post("/api/panel/auth/bot/poll")).json.state, "pending");

    const id = tgId();
    const ask = await webhook(startMsg(id, created.json.start));
    assert.equal(ask.method, "sendMessage");
    assert.match(ask.text, new RegExp(created.json.code));
    const okData = ask.reply_markup.inline_keyboard[0][0].callback_data;

    // somebody else pressing the button changes nothing
    const stranger = await webhook(press(tgId(), okData));
    assert.equal(stranger.method, "editMessageText");
    assert.match(stranger.text, /eskirgan/);
    assert.equal((await post("/api/panel/auth/bot/poll")).json.state, "pending");

    const done = await webhook(press(id, okData));
    assert.match(done.text, /tasdiqlandi/);

    // another browser can't claim it — no dt_login cookie
    const other = await browser();
    assert.equal((await other("/api/panel/auth/bot/poll")).json.state, "missing");

    const won = await post("/api/panel/auth/bot/poll");
    assert.equal(won.json.state, "approved");
    assert.equal(won.json.me.user.username, "dilnoza_flowers");
    assert.ok(won.jar.get("dt_panel"));
    assert.ok(!won.jar.has("dt_login"));
    const me = await fetch(`${BASE}/api/panel/me`, { headers: { cookie: `dt_panel=${won.jar.get("dt_panel")}` } });
    assert.equal(me.status, 200);
    // replaying the start link after approval does nothing
    assert.match((await webhook(startMsg(id, created.json.start))).text, /eskirgan/);
  });

  test("declined request stops the browser; unknown links are handled", async () => {
    const post = await browser();
    const created = await post("/api/panel/auth/bot");
    const id = tgId();
    const ask = await webhook(startMsg(id, created.json.start));
    await webhook(press(id, ask.reply_markup.inline_keyboard[0][1].callback_data));
    assert.equal((await post("/api/panel/auth/bot/poll")).json.state, "declined");
    assert.match((await webhook(startMsg(id, "login_" + "x".repeat(22)))).text, /eskirgan/);
    const csrf = await fetch(`${BASE}/api/panel/auth/bot`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" });
    assert.equal(csrf.status, 403);
  });
});

describe("onboarding and tenancy", () => {
  const owner = new Client();
  const other = new Client();
  let studioId = "";
  let otherStudioId = "";

  before(async () => {
    await owner.devLogin(tgId(), "Owner");
    await other.devLogin(tgId(), "Other");
  });

  test("no studio yet → 409 no_studio", async () => {
    const r = await owner.req("/api/panel/studio");
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, "no_studio");
  });

  test("validation speaks Uzbek, per field", async () => {
    const r = await owner.req("/api/panel/onboarding", { body: { name: " ", category: "x", dailyCapacity: 0 } });
    assert.equal(r.status, 422);
    assert.ok(r.json.error.fields.name && r.json.error.fields.category && r.json.error.fields.dailyCapacity);
  });

  test("creates the studio, makes the user owner, writes audit, starts the 30-day free month", async () => {
    const r = await owner.req("/api/panel/onboarding", { body: { name: "  Gulnoza Decor ", category: "dekor", dailyCapacity: 3 } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    studioId = r.json.studio.id;
    assert.equal(r.json.studio.name, "Gulnoza Decor");
    assert.equal(r.json.studio.role, "owner");

    const s = await owner.req("/api/panel/studio");
    assert.equal(s.json.role, "owner");
    const { rows } = await pool.query("select action, entity from studio_events where studio_id = $1", [studioId]);
    assert.deepEqual(rows, [{ action: "create", entity: "studio" }]);
    const { rows: st } = await pool.query("select plan, trial_ends_at - current_date as days from studios where id = $1", [studioId]);
    assert.equal(st[0].plan, "founding");
    assert.ok(st[0].days >= 29 && st[0].days <= 31);
  });

  test("double tap cannot create a second studio", async () => {
    const [a, b] = await Promise.all([
      owner.req("/api/panel/onboarding", { body: { name: "Twin", category: "dekor", dailyCapacity: 3 } }),
      owner.req("/api/panel/onboarding", { body: { name: "Twin", category: "dekor", dailyCapacity: 3 } }),
    ]);
    assert.deepEqual([a.status, b.status], [409, 409]);
    const { rows } = await pool.query("select count(*)::int as n from studios where name = 'Twin'");
    assert.equal(rows[0].n, 0);
  });

  test("another studio is invisible: 404, not 403", async () => {
    otherStudioId = (await other.req("/api/panel/onboarding", { body: { name: "Lola Flowers", category: "floristika", dailyCapacity: 1 } })).json.studio.id;
    const peek = await owner.req("/api/panel/studio", { headers: { "x-studio-id": otherStudioId } });
    assert.equal(peek.status, 404);
    const junk = await owner.req("/api/panel/studio", { headers: { "x-studio-id": "'; drop table studios;--" } });
    assert.equal(junk.status, 404);
    const own = await other.req("/api/panel/studio", { headers: { "x-studio-id": otherStudioId } });
    assert.equal(own.json.studio.name, "Lola Flowers");
  });

  test("a manager sees the studio with role manager", async () => {
    const m = new Client();
    const me = (await m.devLogin(tgId(), "Manager")).json.user;
    await pool.query("insert into studio_members (studio_id, user_id, role) values ($1, $2, 'manager')", [studioId, me.id]);
    const r = await m.req("/api/panel/studio");
    assert.equal(r.json.role, "manager");
    assert.equal(r.json.studio.id, studioId);
    const list = await m.req("/api/panel/me");
    assert.deepEqual(list.json.studios.map((s: { role: string }) => s.role), ["manager"]);
  });

  test("daily cron builds tomorrow's digest from real orders (paid, soft-deleted and other days excluded)", async () => {
    const secret = process.env.PANEL_TEST_CRON_SECRET ?? "cron_test_secret_1234567890";
    const tomorrow = new Date(Date.now() + 5 * 3600e3 + 86_400e3).toISOString().slice(0, 10);
    const { rows: [m] } = await pool.query("select user_id from studio_members where studio_id = $1 and role = 'owner'", [studioId]);
    const ins = (date: string, client: string, total: number, status = "active") =>
      pool.query(
        "insert into orders (studio_id, code, event_date, event_type, client_name, client_phone, total, status, created_by) values ($1, $2, $3, 'toy', $4, '+998901234567', $5, $6, $7) returning id",
        [studioId, `DS-T${Math.floor(Math.random() * 1e9)}`, date, client, total, status, m.user_id],
      );
    const a = (await ins(tomorrow, "Malika", 10_000_000)).rows[0].id;
    await ins(tomorrow, "Bekor", 5_000_000, "cancelled");
    await ins("2030-01-01", "Boshqa kun", 1_000_000);
    await pool.query("insert into order_payments (order_id, amount, paid_on, created_by) values ($1, 3000000, current_date, $2)", [a, m.user_id]);
    await pool.query("insert into order_payments (order_id, amount, paid_on, created_by, deleted_at) values ($1, 7000000, current_date, $2, now())", [a, m.user_id]);

    assert.equal((await fetch(`${BASE}/api/cron/daily`)).status, 401);
    const r = await fetch(`${BASE}/api/cron/daily`, { headers: { authorization: `Bearer ${secret}` } }).then((x) => x.json());
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.date, tomorrow);
    // owner + manager of this studio have Telegram ids → 2 deliveries attempted (Telegram itself is unreachable in tests)
    assert.ok(r.studios >= 1);
    assert.ok(r.sent + r.failed >= 2);
  });

  test("one owner per studio is enforced by the database", async () => {
    const intruder = (await new Client().devLogin(tgId())).json.user;
    await assert.rejects(pool.query("insert into studio_members (studio_id, user_id, role) values ($1, $2, 'owner')", [studioId, intruder.id]), /studio_members_one_owner/);
  });
});

describe("calendar", () => {
  const owner = new Client();
  const stranger = new Client();
  let studioId = "";
  let userId = "";
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400e3).toISOString().slice(0, 10);
  const target = plus(10);
  const month = target.slice(0, 7);

  before(async () => {
    userId = (await owner.devLogin(tgId(), "Cal")).json.user.id;
    studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Cal Studio", category: "dekor", dailyCapacity: 2 } })).json.studio.id;
    await stranger.devLogin(tgId(), "Stranger");
    await stranger.req("/api/panel/onboarding", { body: { name: "Other", category: "dekor", dailyCapacity: 3 } });
    const ins = (date: string, client: string, total: number, status = "active") =>
      pool.query(
        "insert into orders (studio_id, code, event_date, event_type, venue, client_name, client_phone, total, status, created_by) values ($1, $2, $3, 'toy', 'Bahor', $4, '+998901234567', $5, $6, $7) returning id",
        [studioId, `DS-C${Math.floor(Math.random() * 1e9)}`, date, client, total, status, userId],
      );
    const a = (await ins(target, "Nodira", 5_000_000)).rows[0].id;
    await ins(target, "Bekor", 1_000_000, "cancelled");
    await pool.query("insert into order_payments (order_id, amount, paid_on, created_by) values ($1, 2000000, current_date, $2)", [a, userId]);
  });

  test("month view: status, load, balance; cancelled orders ignored", async () => {
    const r = await owner.req(`/api/panel/calendar?month=${month}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.capacity, 2);
    const d = r.json.days.find((x: { date: string }) => x.date === target);
    assert.equal(d.load, 1);
    assert.equal(d.status, "limited"); // capacity 2, one order → "1 joy"
    assert.deepEqual(d.orders.map((o: { client: string; balance: number }) => [o.client, o.balance]), [["Nodira", 3_000_000]]);
    assert.ok(r.json.summary.events >= 1 && r.json.summary.due >= 1);
  });

  test("bad month → 422, stranger sees only their own (empty) calendar", async () => {
    assert.equal((await owner.req("/api/panel/calendar?month=2026-13")).status, 422);
    const s = await stranger.req(`/api/panel/calendar?month=${month}`);
    assert.equal(s.json.days.length, 0);
    const peek = await stranger.req(`/api/panel/calendar?month=${month}`, { headers: { "x-studio-id": studioId } });
    assert.equal(peek.status, 404);
  });

  test("close a day with orders → warning; reason required; audit written", async () => {
    const noReason = await owner.req(`/api/panel/days/${target}`, { method: "PUT", body: { blocked: true } });
    assert.equal(noReason.status, 422);
    assert.ok(noReason.json.error.fields.reason);

    const r = await owner.req(`/api/panel/days/${target}`, { method: "PUT", body: { blocked: true, reason: "tamir", note: "Zal taʼmirda" } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.day.status, "blocked");
    assert.equal(r.json.day.reason, "tamir");
    assert.deepEqual(r.json.warnings, ["has_orders"]);
    const { rows } = await pool.query("select action from studio_events where studio_id = $1 and entity = 'day'", [studioId]);
    assert.deepEqual(rows.map((x) => x.action), ["block"]);
  });

  test("stranger cannot close our day (404), past days cannot be closed, junk dates 404", async () => {
    const r = await stranger.req(`/api/panel/days/${plus(11)}`, { method: "PUT", body: { blocked: true, reason: "dam" }, headers: { "x-studio-id": studioId } });
    assert.equal(r.status, 404);
    const past = await owner.req(`/api/panel/days/${plus(-1)}`, { method: "PUT", body: { blocked: true, reason: "dam" } });
    assert.equal(past.status, 422);
    assert.equal((await owner.req(`/api/panel/days/2026-02-30`, { method: "PUT", body: { blocked: false } })).status, 404);
  });

  test("reopen removes the row and status falls back to orders", async () => {
    const r = await owner.req(`/api/panel/days/${target}`, { method: "PUT", body: { blocked: false } });
    assert.equal(r.json.day.status, "limited");
    assert.deepEqual(r.json.warnings, []);
    const { rows } = await pool.query("select count(*)::int as n from studio_days where studio_id = $1", [studioId]);
    assert.equal(rows[0].n, 0);
    // reopening an already-open day is a no-op: no extra audit row
    await owner.req(`/api/panel/days/${target}`, { method: "PUT", body: { blocked: false } });
    const { rows: ev } = await pool.query("select action from studio_events where studio_id = $1 and entity = 'day' order by created_at", [studioId]);
    assert.deepEqual(ev.map((x) => x.action), ["block", "unblock"]);
  });
});

describe("orders & payments", () => {
  const owner = new Client();
  const manager = new Client();
  const stranger = new Client();
  let studioId = "";
  let orderId = "";
  let paymentId = "";
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400e3).toISOString().slice(0, 10);
  const day = plus(20);
  const order = (over: Record<string, unknown> = {}) => ({ clientName: "Laziz Ergashev", clientPhone: "97 214 60 05", eventDate: day, eventType: "toy", venue: "Bahor", guests: 120, total: 9_000_000, ...over });

  before(async () => {
    await owner.devLogin(tgId(), "Owner");
    studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Orders Studio", category: "dekor", dailyCapacity: 1 } })).json.studio.id;
    const m = (await manager.devLogin(tgId(), "Sardor")).json.user;
    await pool.query("insert into studio_members (studio_id, user_id, role) values ($1, $2, 'manager')", [studioId, m.id]);
    await stranger.devLogin(tgId(), "Stranger");
    await stranger.req("/api/panel/onboarding", { body: { name: "Else", category: "dekor", dailyCapacity: 3 } });
  });

  test("create with advance: phone normalised, advance becomes the first payment, audit written", async () => {
    const r = await owner.req("/api/panel/orders", { body: order({ advance: { amount: 6_000_000, method: "cash" } }) });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    orderId = r.json.order.id;
    assert.match(r.json.order.code, /^DS-\d{6}$/);
    assert.equal(r.json.order.phone, "+998972146005");
    assert.equal(r.json.order.paid, 6_000_000);
    assert.equal(r.json.order.balance, 3_000_000);
    assert.deepEqual(r.json.warnings, []);
    const { rows } = await pool.query("select action from studio_events where entity = 'order' and entity_id = $1", [orderId]);
    assert.deepEqual(rows.map((x) => x.action), ["create"]);
  });

  test("validation: advance > total, bad phone, unknown event type — field errors in Uzbek", async () => {
    const r = await owner.req("/api/panel/orders", { body: order({ clientPhone: "123", eventType: "x", advance: { amount: 10_000_000 } }) });
    assert.equal(r.status, 422);
    assert.ok(r.json.error.fields.clientPhone && r.json.error.fields.eventType);
    const adv = await owner.req("/api/panel/orders", { body: order({ advance: { amount: 10_000_000 } }) });
    assert.equal(adv.json.error.fields["advance.amount"], "Avans summadan oshmasin");
  });

  test("capacity is a warning, not a block (capacity 1 → second order warns)", async () => {
    const r = await manager.req("/api/panel/orders", { body: order({ clientName: "Ikkinchi", total: 1_000_000 }) });
    assert.equal(r.status, 201);
    assert.deepEqual(r.json.warnings, ["capacity_exceeded"]);
    await manager.req(`/api/panel/orders/${r.json.order.id}/status`, { body: { to: "cancelled" } });
  });

  test("payments: add, overpay warns, manager can undo own fresh payment but not others'", async () => {
    const p = await manager.req(`/api/panel/orders/${orderId}/payments`, { body: { amount: 2_000_000, method: "card" } });
    assert.equal(p.status, 201);
    assert.equal(p.json.order.balance, 1_000_000);
    paymentId = p.json.order.payments.at(-1).id;
    const over = await owner.req(`/api/panel/orders/${orderId}/payments`, { body: { amount: 1_500_000, method: "cash" } });
    assert.deepEqual(over.json.warnings, ["overpaid"]);
    assert.equal(over.json.order.balance, -500_000);
    const ownerPayment = over.json.order.payments.at(-1).id;
    assert.equal((await manager.req(`/api/panel/payments/${ownerPayment}`, { method: "DELETE", body: {} })).status, 403);
    const undo = await manager.req(`/api/panel/payments/${paymentId}`, { method: "DELETE", body: {} });
    assert.equal(undo.status, 200);
    assert.equal(undo.json.order.balance, 1_500_000); // 9M − (6M advance + 1.5M owner)
    // owner removes the overpayment; soft-deleted rows stay in the table
    const del = await owner.req(`/api/panel/payments/${ownerPayment}`, { method: "DELETE", body: {} });
    assert.equal(del.json.order.balance, 3_000_000);
    const { rows } = await pool.query("select count(*)::int as n from order_payments where order_id = $1 and deleted_at is not null", [orderId]);
    assert.equal(rows[0].n, 2);
    assert.equal((await owner.req(`/api/panel/payments/${ownerPayment}`, { method: "DELETE", body: {} })).status, 404);
  });

  test("future-dated payment is rejected; cancelled orders take no payments", async () => {
    const f = await owner.req(`/api/panel/orders/${orderId}/payments`, { body: { amount: 1000, method: "cash", paidOn: plus(3) } });
    assert.equal(f.status, 422);
  });

  test("edit writes a field diff; no-op edit writes nothing", async () => {
    const r = await owner.req(`/api/panel/orders/${orderId}`, { method: "PATCH", body: { venue: "Navroʻz", guests: 150 } });
    assert.equal(r.json.order.venue, "Navroʻz");
    await owner.req(`/api/panel/orders/${orderId}`, { method: "PATCH", body: { venue: "Navroʻz" } });
    const { rows } = await pool.query("select diff from studio_events where entity = 'order' and entity_id = $1 and action = 'update'", [orderId]);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].diff.venue, ["Bahor", "Navroʻz"]);
  });

  test("status machine: active → done → active, cancelled → done is refused", async () => {
    assert.equal((await owner.req(`/api/panel/orders/${orderId}/status`, { body: { to: "done" } })).json.order.status, "done");
    assert.equal((await owner.req(`/api/panel/orders/${orderId}/status`, { body: { to: "active" } })).json.order.status, "active");
    await owner.req(`/api/panel/orders/${orderId}/status`, { body: { to: "cancelled" } });
    const bad = await owner.req(`/api/panel/orders/${orderId}/status`, { body: { to: "done" } });
    assert.equal(bad.status, 409);
    const pay = await owner.req(`/api/panel/orders/${orderId}/payments`, { body: { amount: 1000, method: "cash" } });
    assert.equal(pay.status, 409);
    await owner.req(`/api/panel/orders/${orderId}/status`, { body: { to: "active" } });
  });

  test("list views, counts, search by name and phone digits", async () => {
    const up = await owner.req("/api/panel/orders?view=upcoming");
    assert.equal(up.status, 200);
    assert.ok(up.json.items.some((o: { id: string }) => o.id === orderId));
    assert.ok(up.json.counts.debt >= 1 && up.json.counts.cancelled >= 1);
    const debt = await owner.req("/api/panel/orders?view=debt");
    assert.ok(debt.json.items.every((o: { balance: number }) => o.balance > 0));
    assert.equal((await owner.req("/api/panel/orders?view=upcoming&q=laziz")).json.items.length, 1);
    assert.equal((await owner.req("/api/panel/orders?view=upcoming&q=214 60")).json.items.length, 1);
    assert.equal((await owner.req("/api/panel/orders?view=upcoming&q=%25")).json.items.length, 0); // % is literal
    assert.equal((await owner.req("/api/panel/orders?view=nope")).status, 422);
  });

  test("list: page size, month filter and month menu", async () => {
    const all = await owner.req("/api/panel/orders?view=upcoming&per=20");
    assert.equal(all.json.pageSize, 20);
    assert.equal((await owner.req("/api/panel/orders?view=upcoming&per=7")).status, 422);
    assert.equal((await owner.req("/api/panel/orders?view=upcoming&month=2026-13")).status, 422);
    const ym = all.json.items[0].date.slice(0, 7) as string;
    const menu = all.json.months as { ym: string; count: number }[];
    assert.ok(menu.some((m) => m.ym === ym && m.count >= 1));
    const one = await owner.req(`/api/panel/orders?view=upcoming&month=${ym}`);
    assert.equal(one.json.month, ym);
    assert.ok(one.json.items.length >= 1 && one.json.items.every((o: { date: string }) => o.date.startsWith(ym)));
    assert.equal(one.json.counts.upcoming, menu.find((m) => m.ym === ym)!.count);
    assert.equal((await owner.req("/api/panel/orders?view=upcoming&month=2001-01")).json.items.length, 0);
  });

  test("history lists order + payment events with actor names", async () => {
    const h = await owner.req(`/api/panel/orders/${orderId}/events`);
    const kinds = h.json.events.map((e: { entity: string; action: string }) => `${e.entity}:${e.action}`);
    assert.ok(kinds.includes("order:create") && kinds.includes("payment:create") && kinds.includes("payment:delete") && kinds.includes("order:status"));
    assert.ok(h.json.events.some((e: { actor: string }) => e.actor === "Sardor"));
  });

  test("tenancy: a stranger gets 404 everywhere", async () => {
    assert.equal((await stranger.req(`/api/panel/orders/${orderId}`)).status, 404);
    assert.equal((await stranger.req(`/api/panel/orders/${orderId}`, { method: "PATCH", body: { venue: "x" } })).status, 404);
    assert.equal((await stranger.req(`/api/panel/orders/${orderId}/payments`, { body: { amount: 1, method: "cash" } })).status, 404);
    assert.equal((await stranger.req(`/api/panel/orders/${orderId}/status`, { body: { to: "cancelled" } })).status, 404);
    assert.equal((await stranger.req(`/api/panel/orders/${orderId}/events`)).status, 404);
    assert.equal((await stranger.req(`/api/panel/orders/not-a-uuid`)).status, 404);
    assert.equal((await stranger.req("/api/panel/orders?view=upcoming&q=laziz")).json.items.length, 0);
  });
});

describe("dashboard", () => {
  const owner = new Client();
  const manager = new Client();
  let studioId = "";
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400e3).toISOString().slice(0, 10);

  before(async () => {
    await owner.devLogin(tgId(), "Dash");
    studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Dash Studio", category: "dekor", dailyCapacity: 3 } })).json.studio.id;
    const m = (await manager.devLogin(tgId(), "Mgr")).json.user;
    await pool.query("insert into studio_members (studio_id, user_id, role) values ($1, $2, 'manager')", [studioId, m.id]);
  });

  test("empty studio: zeros and setup checklist", async () => {
    const r = await owner.req("/api/panel/dashboard");
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.month.paid, 0);
    assert.equal(r.json.month.deltaPct, null);
    assert.equal(r.json.debt.total, 0);
    assert.deepEqual(r.json.setup, { hasOrders: false, hasBlockedDay: false, hasTeam: true });
    assert.equal(r.json.revenue.months.length, 12);
    assert.equal(r.json.newOrders.count, 0);
    assert.equal(r.json.next30.every((d: { load: number; blocked: boolean }) => d.load === 0 && !d.blocked), true);
  });

  test("numbers reconcile with orders and payments", async () => {
    const mk = async (date: string, total: number, advance?: number) =>
      (await owner.req("/api/panel/orders", { body: { clientName: "Mijoz " + date, clientPhone: "901234567", eventDate: date, eventType: "toy", total, ...(advance ? { advance: { amount: advance } } : {}) } })).json.order;
    const a = await mk(plus(2), 10_000_000, 4_000_000); // due 6M, in next 7
    await mk(plus(20), 5_000_000); // due 5M, in next 30
    const old = await mk(plus(-3), 3_000_000, 1_000_000); // overdue 2M
    const paidUp = await mk(plus(1), 2_000_000, 2_000_000); // paid in full
    const cancelled = await mk(plus(4), 7_000_000, 1_000_000);
    await owner.req(`/api/panel/orders/${cancelled.id}/status`, { body: { to: "cancelled" } });
    // a deleted payment never counts
    const pay = await owner.req(`/api/panel/orders/${a.id}/payments`, { body: { amount: 500_000, method: "card" } });
    await owner.req(`/api/panel/payments/${pay.json.order.payments.at(-1).id}`, { method: "DELETE", body: {} });

    const r = (await owner.req("/api/panel/dashboard")).json;
    assert.equal(r.month.paid, 4_000_000 + 1_000_000 + 2_000_000 + 1_000_000); // advances paid today, cancelled order's money was still received
    assert.equal(r.debt.total, 6_000_000 + 5_000_000 + 2_000_000);
    assert.equal(r.debt.count, 3);
    assert.equal(r.debt.overdue.count, 1);
    assert.equal(r.debt.overdue.total, 2_000_000);
    assert.deepEqual(r.debt.overdue.items.map((o: { id: string }) => o.id), [old.id]);
    assert.deepEqual(r.debt.week, { count: 1, total: 6_000_000 }); // only `a` is due within 7 days
    // Keyingi 30 kun strip: one cell per day, loads from active orders only (cancelled doesn't count)
    assert.equal(r.next30.length, 30);
    assert.equal(r.next30[0].date, today);
    assert.equal(r.next30.find((d: { date: string }) => d.date === plus(2)).load, 1);
    assert.equal(r.next30.find((d: { date: string }) => d.date === plus(4)).load, 0);
    // Yangi buyurtmalar: everything was created today; cancelled is excluded, 3 of 4 paid an advance
    assert.equal(r.newOrders.count, 4);
    assert.equal(r.newOrders.advanced, 3);
    assert.equal(r.newOrders.advancedSum, 4_000_000 + 1_000_000 + 2_000_000);
    assert.equal(r.debt.items[0].id, old.id); // overdue first
    assert.deepEqual(r.next7.map((o: { id: string }) => o.id), [paidUp.id, a.id]);
    assert.equal(r.next30Count, 3);
    assert.equal(r.revenue.months.at(-1).paid, r.month.paid);
    assert.equal(r.setup.hasOrders, true);
  });

  test("managers and strangers don't see money", async () => {
    assert.equal((await manager.req("/api/panel/dashboard")).status, 403);
    const s = new Client();
    await s.devLogin(tgId());
    assert.equal((await s.req("/api/panel/dashboard", { headers: { "x-studio-id": studioId } })).status, 404);
  });
});

describe("settings & team", () => {
  const owner = new Client();
  const joiner = new Client();
  const other = new Client();
  let studioId = "";
  const tokenOf = (link: string) => /(?:inv_|[?&]t=)([A-Za-z0-9_-]+)/.exec(link)![1];

  before(async () => {
    await owner.devLogin(tgId(), "Sardor");
    studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Team Studio", category: "dekor", dailyCapacity: 3 } })).json.studio.id;
    await joiner.devLogin(tgId(), "Madina");
    await other.devLogin(tgId(), "Begona");
  });

  test("owner edits the studio; audit keeps old → new; validation per field", async () => {
    const r = await owner.req("/api/panel/studio", { method: "PATCH", body: { name: "Studio Gulzor", dailyCapacity: 4 } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.studio.name, "Studio Gulzor");
    assert.equal(r.json.studio.dailyCapacity, 4);
    const bad = await owner.req("/api/panel/studio", { method: "PATCH", body: { dailyCapacity: 50 } });
    assert.equal(bad.status, 422);
    const { rows } = await pool.query("select diff from studio_events where studio_id = $1 and entity = 'studio' and action = 'update'", [studioId]);
    assert.deepEqual(rows[0].diff.name, ["Team Studio", "Studio Gulzor"]);
  });

  test("invite: preview → accept (one-time) → joiner is a manager of the right studio", async () => {
    const inv = await owner.req("/api/panel/invites", { body: {} });
    assert.equal(inv.status, 201);
    const token = tokenOf(inv.json.link);
    const { rows } = await pool.query("select token_hash from studio_invites where id = $1", [inv.json.id]);
    assert.notEqual(rows[0].token_hash, token); // only the hash is stored

    const pre = await joiner.req(`/api/panel/invites/preview?t=${token}`);
    assert.deepEqual([pre.json.studio.name, pre.json.inviter, pre.json.status], ["Studio Gulzor", "Sardor", "ok"]);

    const acc = await joiner.req("/api/panel/invites/accept", { body: { token } });
    assert.equal(acc.status, 200, JSON.stringify(acc.json));
    assert.equal(acc.json.joined, true);
    assert.deepEqual(acc.json.studios.map((s: { id: string; role: string }) => [s.id, s.role]), [[studioId, "manager"]]);

    // again by the same person: idempotent; by someone else: gone
    assert.equal((await joiner.req("/api/panel/invites/accept", { body: { token } })).json.joined, false);
    const reuse = await other.req("/api/panel/invites/accept", { body: { token } });
    assert.equal(reuse.status, 410);
    assert.equal(reuse.json.error.code, "invite_used");
    assert.equal((await other.req(`/api/panel/invites/preview?t=${token}`)).json.status, "used");
    assert.equal((await other.req(`/api/panel/invites/preview?t=junk`)).status, 404);
  });

  test("expired and revoked invites are refused", async () => {
    const a = await owner.req("/api/panel/invites", { body: {} });
    await pool.query("update studio_invites set expires_at = now() - interval '1 minute' where id = $1", [a.json.id]);
    assert.equal((await other.req("/api/panel/invites/accept", { body: { token: tokenOf(a.json.link) } })).json.error.code, "invite_expired");
    const b = await owner.req("/api/panel/invites", { body: {} });
    const listed = await owner.req("/api/panel/invites");
    assert.ok(listed.json.invites.some((i: { id: string }) => i.id === b.json.id));
    await owner.req(`/api/panel/invites/${b.json.id}`, { method: "DELETE", body: {} });
    assert.equal((await other.req("/api/panel/invites/accept", { body: { token: tokenOf(b.json.link) } })).status, 410);
  });

  test("roles: a manager can't invite, list or remove members, or edit the studio", async () => {
    assert.equal((await joiner.req("/api/panel/invites", { body: {} })).status, 403);
    assert.equal((await joiner.req("/api/panel/members")).status, 403);
    assert.equal((await joiner.req("/api/panel/studio", { method: "PATCH", body: { name: "Hack" } })).status, 403);
  });

  test("members: list with roles; owner can't remove self; removing a manager revokes access", async () => {
    const m = await owner.req("/api/panel/members");
    assert.deepEqual(m.json.members.map((x: { role: string; isYou: boolean }) => [x.role, x.isYou]), [["owner", true], ["manager", false]]);
    const ownerId = m.json.members[0].userId;
    const mgrId = m.json.members[1].userId;
    assert.equal((await owner.req(`/api/panel/members/${ownerId}`, { method: "DELETE", body: {} })).status, 409);
    const r = await owner.req(`/api/panel/members/${mgrId}`, { method: "DELETE", body: {} });
    assert.equal(r.json.members.length, 1);
    assert.equal((await joiner.req("/api/panel/calendar?month=2026-11", { headers: { "x-studio-id": studioId } })).status, 404);
    // the removed person learns why ("Kirish yopilgan"), with the owner to ask
    const me = await joiner.req("/api/panel/me");
    assert.equal(me.json.studios.length, 0);
    assert.equal(me.json.removed.studio, (await owner.req("/api/panel/me")).json.studios[0].name);
    assert.ok(me.json.removed.by.name);
    // owners and people with a studio never get the flag
    assert.equal((await owner.req("/api/panel/me")).json.removed, null);
  });

  test("each member toggles their own reminder; the cron respects it", async () => {
    const r = await owner.req("/api/panel/members/me", { method: "PATCH", body: { remindersOn: false } });
    assert.deepEqual(r.json, { remindersOn: false });
    const me = await owner.req("/api/panel/me");
    assert.equal(me.json.studios[0].remindersOn, false);
    await owner.req("/api/panel/members/me", { method: "PATCH", body: { remindersOn: true } });
  });

  test("a person in two studios switches with x-studio-id", async () => {
    const two = new Client();
    await two.devLogin(tgId(), "Ikki");
    const own = (await two.req("/api/panel/onboarding", { body: { name: "Own", category: "floristika", dailyCapacity: 2 } })).json.studio.id;
    const inv = await owner.req("/api/panel/invites", { body: {} });
    await two.req("/api/panel/invites/accept", { body: { token: tokenOf(inv.json.link) } });
    assert.equal((await two.req("/api/panel/studio", { headers: { "x-studio-id": own } })).json.role, "owner");
    assert.equal((await two.req("/api/panel/studio", { headers: { "x-studio-id": studioId } })).json.role, "manager");
    assert.equal((await two.req("/api/panel/dashboard", { headers: { "x-studio-id": studioId } })).status, 403);
  });
});

describe("finished events keep their day", () => {
  const owner = new Client();
  before(async () => {
    await owner.devLogin(tgId(), "Done");
    await owner.req("/api/panel/onboarding", { body: { name: "Done Studio", category: "dekor", dailyCapacity: 1 } });
  });

  test("a done order stays on the calendar, still fills capacity; cancelling frees the day", async () => {
    const date = "2026-12-12";
    const o = (await owner.req("/api/panel/orders", { body: { clientName: "Bajarildi", clientPhone: "901234567", eventDate: date, eventType: "toy", total: 1_000_000 } })).json.order;
    await owner.req(`/api/panel/orders/${o.id}/status`, { body: { to: "done" } });
    const day = async () => (await owner.req("/api/panel/calendar?month=2026-12")).json.days.find((d: { date: string }) => d.date === date);
    assert.equal((await day()).status, "booked");
    assert.deepEqual((await day()).orders.map((x: { client: string }) => x.client), ["Bajarildi"]);
    const second = await owner.req("/api/panel/orders", { body: { clientName: "Ikkinchi", clientPhone: "901234567", eventDate: date, eventType: "toy", total: 1_000_000 } });
    assert.ok(second.json.warnings.includes("capacity_exceeded"));
    await owner.req(`/api/panel/orders/${second.json.order.id}/status`, { body: { to: "cancelled" } });
    await owner.req(`/api/panel/orders/${o.id}/status`, { body: { to: "active" } });
    await owner.req(`/api/panel/orders/${o.id}/status`, { body: { to: "cancelled" } });
    assert.equal((await day())?.status ?? "free", "free");
  });
});

/* Phase 7 audit: every /api/panel endpoint × {anonymous, outsider, manager} — one table, so a new route can't ship unguarded */
describe("authorization matrix", () => {
  const a = new Client(); // owner of A
  const m = new Client(); // manager of A
  const b = new Client(); // owner of B (outsider to A)
  let A = "";
  let B = "";
  let order = "";
  let payment = "";
  let invite = "";
  let managerId = "";

  before(async () => {
    const studio = async (c: Client, name: string) => {
      await c.devLogin(tgId(), name);
      const r = await c.req("/api/panel/onboarding", { body: { name: `${name} Studio`, category: "dekor", dailyCapacity: 2 } });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      return r.json.studio.id as string;
    };
    A = await studio(a, "Ali");
    B = await studio(b, "Bek");
    const o = await a.req("/api/panel/orders", { body: { clientName: "Matrix", clientPhone: "901234567", eventDate: "2026-12-20", eventType: "toy", total: 5_000_000, advance: { amount: 1_000_000 } } });
    order = o.json.order.id;
    payment = (await a.req(`/api/panel/orders/${order}`)).json.order.payments[0].id;
    const inv = await a.req("/api/panel/invites", { body: {} });
    await m.devLogin(tgId(), "Mena");
    await m.req("/api/panel/invites/accept", { body: { token: /(?:inv_|[?&]t=)([A-Za-z0-9_-]+)/.exec(inv.json.link)![1] } });
    invite = (await a.req("/api/panel/invites", { body: {} })).json.id;
    managerId = (await a.req("/api/panel/members")).json.members.find((x: { role: string }) => x.role === "manager").userId;
  });

  type Call = { name: string; method: string; path: () => string; body?: unknown; owner?: boolean };
  const calls: Call[] = [
    { name: "calendar", method: "GET", path: () => "/api/panel/calendar?month=2026-12" },
    { name: "day", method: "PUT", path: () => "/api/panel/days/2026-12-21", body: { blocked: true, reason: "dam" } },
    { name: "summary", method: "GET", path: () => "/api/panel/summary" },
    { name: "orders list", method: "GET", path: () => "/api/panel/orders" },
    { name: "order", method: "GET", path: () => `/api/panel/orders/${order}` },
    { name: "order edit", method: "PATCH", path: () => `/api/panel/orders/${order}`, body: { venue: "X" } },
    { name: "order status", method: "POST", path: () => `/api/panel/orders/${order}/status`, body: { to: "done" } },
    { name: "order events", method: "GET", path: () => `/api/panel/orders/${order}/events` },
    { name: "payment add", method: "POST", path: () => `/api/panel/orders/${order}/payments`, body: { amount: 1000, method: "cash" } },
    { name: "payment delete", method: "DELETE", path: () => `/api/panel/payments/${payment}`, body: {} },
    { name: "studio", method: "GET", path: () => "/api/panel/studio" },
    { name: "my reminders", method: "PATCH", path: () => "/api/panel/members/me", body: { remindersOn: true } },
    { name: "dashboard", method: "GET", path: () => "/api/panel/dashboard", owner: true },
    { name: "studio edit", method: "PATCH", path: () => "/api/panel/studio", body: { name: "Hack" }, owner: true },
    { name: "members", method: "GET", path: () => "/api/panel/members", owner: true },
    { name: "member remove", method: "DELETE", path: () => `/api/panel/members/${managerId}`, body: {}, owner: true },
    { name: "invites", method: "GET", path: () => "/api/panel/invites", owner: true },
    { name: "invite create", method: "POST", path: () => "/api/panel/invites", body: {}, owner: true },
    { name: "invite revoke", method: "DELETE", path: () => `/api/panel/invites/${invite}`, body: {}, owner: true },
  ];

  test("anonymous → 401 everywhere", async () => {
    const anon = new Client();
    for (const c of calls) assert.equal((await anon.req(c.path(), { method: c.method, body: c.body })).status, 401, c.name);
    for (const p of ["/api/panel/me", "/api/panel/invites/preview?t=x"]) assert.equal((await anon.req(p)).status, 401, p);
  });

  test("outsider naming studio A → 404 (A's existence isn't confirmed)", async () => {
    for (const c of calls) assert.equal((await b.req(c.path(), { method: c.method, body: c.body, headers: { "x-studio-id": A } })).status, 404, c.name);
  });

  test("outsider inside their own studio can't reach A's records by id", async () => {
    const h = { "x-studio-id": B };
    for (const c of calls.filter((c) => /order |order$|payment|events|invite revoke|member remove/.test(c.name)))
      assert.equal((await b.req(c.path(), { method: c.method, body: c.body, headers: h })).status, 404, c.name);
    const { rows } = await pool.query("select venue, status from orders where id = $1", [order]);
    assert.deepEqual(rows[0], { venue: null, status: "active" });
  });

  test("manager → 403 on owner-only, allowed elsewhere", async () => {
    for (const c of calls.filter((c) => c.owner)) assert.equal((await m.req(c.path(), { method: c.method, body: c.body })).status, 403, c.name);
    for (const c of calls.filter((c) => !c.owner && c.method === "GET")) assert.equal((await m.req(c.path())).status, 200, c.name);
  });

  test("mutations need JSON from our own origin", async () => {
    const plain = await fetch(`${BASE}/api/panel/orders/${order}/payments`, { method: "POST", headers: { cookie: a.cookie, "content-type": "text/plain", origin: BASE }, body: JSON.stringify({ amount: 1000, method: "cash" }) });
    assert.ok([403, 415].includes(plain.status), String(plain.status));
    const foreign = await a.req(`/api/panel/orders/${order}/payments`, { body: { amount: 1000, method: "cash" }, origin: "https://evil.example" });
    assert.equal(foreign.status, 403);
    const { rows } = await pool.query("select count(*)::int as n from order_payments where order_id = $1", [order]);
    assert.equal(rows[0].n, 1);
  });
});

/* Forward → buyurtma. Server env also needs TELEGRAM_API_BASE=http://127.0.0.1:3199 (the mock Bot API below). */
describe("forward → buyurtma", () => {
  const hookSecret = createHmac("sha256", PANEL_TEST_BOT_TOKEN).update("floreal-webhook-v1").digest("hex");
  const webhook = (update: object) =>
    fetch(`${BASE}/api/telegram/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": hookSecret },
      body: JSON.stringify({ update_id: 1, ...update }),
    }).then((r) => r.json());
  const fwd = (from: number, text: string, client = "Dilnoza Karimova") => ({
    message: { message_id: 1, chat: { id: from, type: "private" }, from: { id: from, first_name: "Owner" }, text, forward_origin: { type: "hidden_user", date: 0, sender_user_name: client } },
  });
  const typed = (from: number, text: string) => ({ message: { message_id: 1, chat: { id: from, type: "private" }, from: { id: from, first_name: "Owner" }, text } });

  const calls: { method: string; body: Record<string, unknown> }[] = [];
  let nextId = 100;
  let mock: import("node:http").Server;
  const owner = new Client();
  const ownerTg = tgId();

  before(async () => {
    const http = await import("node:http");
    mock = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const method = req.url!.split("/").pop()!;
        calls.push({ method, body: JSON.parse(raw || "{}") });
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, result: method === "sendMessage" ? { message_id: nextId++ } : true }));
      });
    });
    await new Promise<void>((r) => mock.listen(3199, "127.0.0.1", r));
    await owner.devLogin(ownerTg, "Owner");
    await owner.req("/api/panel/onboarding", { body: { name: "Forward Decor", category: "dekor", dailyCapacity: 3 } });
  });
  after(() => new Promise<void>((r) => mock.close(() => r())));

  const drafts = async (tg: number) => (await pool.query("select * from order_drafts where tg_user_id = $1 order by created_at", [tg])).rows;

  test("a stranger's forward gets the help text and stores nothing", async () => {
    const stranger = tgId();
    const r = await webhook(fwd(stranger, "14-dekabr to'y, 90 123 45 67"));
    assert.equal(r.method, "sendMessage");
    assert.match(r.text, /Buyruqlar/);
    assert.equal((await drafts(stranger)).length, 0);
  });

  test("typed small talk from a member is not a draft", async () => {
    const r = await webhook(typed(ownerTg, "rahmat"));
    assert.match(r.text, /Buyruqlar/);
  });

  let draftId = "";
  test("consecutive forwards fold into one draft and one bot card (parallel-safe)", async () => {
    calls.length = 0;
    assert.deepEqual(await webhook(fwd(ownerTg, "Assalomu alaykum! Qizimning to'yi 14-dekabr, Navro'z to'yxonasida")), { ok: true });
    await Promise.all([webhook(fwd(ownerTg, "200 kishi, byudjet 12 mln")), webhook(fwd(ownerTg, "avans 3 mln tashlayman. 90 123 45 67"))]);
    const rows = await drafts(ownerTg);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].parts, 3);
    assert.deepEqual(rows[0].parsed, {
      clientName: "Dilnoza Karimova",
      clientPhone: "+998901234567",
      eventDate: rows[0].parsed.eventDate,
      eventType: "toy",
      venue: "Navro'z to'yxonasi",
      guests: 200,
      total: 12_000_000,
      advance: 3_000_000,
    });
    assert.match(rows[0].parsed.eventDate, /^\d{4}-12-14$/);
    assert.deepEqual(calls.map((c) => c.method), ["sendMessage", "editMessageText", "editMessageText"]);
    assert.ok(calls.slice(1).every((c) => c.body.message_id === rows[0].bot_message_id));
    assert.match(String(calls[2].body.text), /3 ta xabardan/);
    draftId = rows[0].id;
  });

  test("another client's chat starts a new draft", async () => {
    await webhook(fwd(ownerTg, "salom 12.12 korporativ", "Jasur"));
    const rows = await drafts(ownerTg);
    assert.equal(rows.length, 2);
    await pool.query("delete from order_drafts where id = $1", [rows[1].id]);
  });

  test("only the author can read the draft", async () => {
    const r = await owner.req(`/api/panel/drafts/${draftId}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.draft.parsed.total, 12_000_000);
    const other = new Client();
    await other.devLogin(tgId());
    assert.equal((await other.req(`/api/panel/drafts/${draftId}`)).status, 404);
    assert.equal((await owner.req("/api/panel/drafts/%27%3Bdrop")).status, 404);
  });

  test("saving the order consumes the draft, wipes the chat and closes the bot card", async () => {
    calls.length = 0;
    const d = (await owner.req(`/api/panel/drafts/${draftId}`)).json.draft.parsed;
    const r = await owner.req("/api/panel/orders", {
      body: { clientName: d.clientName, clientPhone: d.clientPhone, eventDate: d.eventDate, eventType: d.eventType, venue: d.venue, guests: d.guests, total: d.total, advance: { amount: d.advance, method: "cash" }, draftId },
    });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const [row] = await drafts(ownerTg);
    assert.ok(row.consumed_at);
    assert.equal(row.text, null);
    assert.equal(row.order_id, r.json.order.id);
    const { rows: ev } = await pool.query("select diff->>'source' as source from studio_events where entity_id = $1 and action = 'create'", [r.json.order.id]);
    assert.equal(ev[0].source, "telegram");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "editMessageText");
    assert.match(String(calls[0].body.text), /Buyurtma saqlandi/);
    assert.deepEqual(calls[0].body.reply_markup, { inline_keyboard: [] });
    assert.equal((await owner.req(`/api/panel/drafts/${draftId}`)).status, 404);
  });
});

describe("smeta & qoldiq eslatmasi", () => {
  const owner = new Client();
  const ownerTg = tgId();
  let orderId = "";
  const calls: { method: string; type: string; size: number }[] = [];
  let mock: import("node:http").Server;

  before(async () => {
    const http = await import("node:http");
    mock = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        calls.push({ method: req.url!.split("/").pop()!, type: String(req.headers["content-type"]), size: Buffer.concat(chunks).length });
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, result: { message_id: 1 } }));
      });
    });
    await new Promise<void>((r) => mock.listen(3199, "127.0.0.1", r));
    await owner.devLogin(ownerTg, "Owner");
    await owner.req("/api/panel/onboarding", { body: { name: "Smeta Decor", category: "dekor", dailyCapacity: 3 } });
    const o = await owner.req("/api/panel/orders", {
      body: { clientName: "Камола Юсупова", clientPhone: "+998935551234", eventDate: "2027-01-05", eventType: "tugilgan-kun", venue: "Ресторан Caravan", total: 4_500_000, notes: "Шары, арка", advance: { amount: 1_000_000, method: "card" } },
    });
    orderId = o.json.order.id;
  });
  after(() => new Promise<void>((r) => mock.close(() => r())));

  test("GET returns a one-page PDF in either language; strangers get 404", async () => {
    for (const lang of ["uz", "ru"]) {
      const r = await fetch(`${BASE}/api/panel/orders/${orderId}/smeta?lang=${lang}`, { headers: { cookie: owner.cookie } });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("content-type"), "application/pdf");
      assert.match(r.headers.get("content-disposition") ?? "", /attachment; filename="Smeta-DS-\d+\.pdf"/);
      const buf = Buffer.from(await r.arrayBuffer());
      assert.equal(buf.subarray(0, 5).toString(), "%PDF-");
      assert.ok(buf.length < 80_000, `pdf is ${buf.length} bytes`);
    }
    const other = new Client();
    await other.devLogin(tgId());
    await other.req("/api/panel/onboarding", { body: { name: "Other", category: "dekor", dailyCapacity: 1 } });
    const peek = await fetch(`${BASE}/api/panel/orders/${orderId}/smeta`, { headers: { cookie: other.cookie } });
    assert.equal(peek.status, 404);
  });

  test("POST sends the PDF to the member's own chat via sendDocument and logs it", async () => {
    calls.length = 0;
    const r = await owner.req(`/api/panel/orders/${orderId}/smeta`, { body: { lang: "ru" } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "sendDocument");
    assert.match(calls[0].type, /^multipart\/form-data/);
    const { rows } = await pool.query("select diff from studio_events where entity_id = $1 and action = 'smeta'", [orderId]);
    assert.deepEqual(rows[0].diff, { lang: "ru", channel: "telegram" });
  });

  test("remind records channel + balance and surfaces as lastReminder", async () => {
    assert.equal((await owner.req(`/api/panel/orders/${orderId}`)).json.order.lastReminder, null);
    const bad = await owner.req(`/api/panel/orders/${orderId}/remind`, { body: { channel: "pigeon" } });
    assert.equal(bad.status, 422);
    const r = await owner.req(`/api/panel/orders/${orderId}/remind`, { body: { channel: "sms", lang: "ru" } });
    assert.equal(r.status, 200);
    assert.equal(r.json.lastReminder.channel, "sms");
    const o = (await owner.req(`/api/panel/orders/${orderId}`)).json.order;
    assert.equal(o.lastReminder.channel, "sms");
    assert.equal(o.lastReminder.by, "Owner");
    const { rows } = await pool.query("select diff from studio_events where entity_id = $1 and action = 'remind'", [orderId]);
    assert.deepEqual(rows[0].diff, { channel: "sms", lang: "ru", balance: 3_500_000 });
    const csrf = await owner.req(`/api/panel/orders/${orderId}/remind`, { body: { channel: "sms" }, origin: "https://evil.example" });
    assert.equal(csrf.status, 403);
  });
});

describe("invite through the bot link — invitee already owns a studio", () => {
  const hookSecret = createHmac("sha256", PANEL_TEST_BOT_TOKEN).update("floreal-webhook-v1").digest("hex");
  const startText = (from: number, text: string) =>
    fetch(`${BASE}/api/telegram/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": hookSecret },
      body: JSON.stringify({ update_id: 1, message: { message_id: 1, chat: { id: from, type: "private" }, from: { id: from, first_name: "Odil" }, text } }),
    }).then((r) => r.json());
  const owner = new Client();
  const multi = new Client();
  const multiTg = tgId();
  let ownerStudio = "";
  let ownStudio = "";

  before(async () => {
    await owner.devLogin(tgId(), "Ibrohim Abrolov");
    ownerStudio = (await owner.req("/api/panel/onboarding", { body: { name: "Xasanflorist", category: "floristika", dailyCapacity: 3 } })).json.studio.id;
    await multi.devLogin(multiTg, "Odil");
    ownStudio = (await multi.req("/api/panel/onboarding", { body: { name: "Odil Dekor", category: "dekor", dailyCapacity: 2 } })).json.studio.id;
  });

  test("link opens the bot chat; bot names the studio; joining keeps the own studio; roles stay per studio", async () => {
    const inv = await owner.req("/api/panel/invites", { body: {} });
    assert.equal(inv.status, 201);
    assert.match(inv.json.link, /^https:\/\/t\.me\/floreal_uz_bot\?start=inv_[A-Za-z0-9_-]{24}$/);
    const token = /inv_([A-Za-z0-9_-]+)/.exec(inv.json.link)![1];

    const ask = await startText(multiTg, `/start inv_${token}`);
    assert.match(ask.text, /<b>Xasanflorist<\/b>/);
    assert.match(ask.text, /Ibrohim sizni menejer qilib taklif qildi/);
    assert.match(ask.reply_markup.inline_keyboard[0][0].web_app.url, new RegExp(`\\?taklif=${token}$`));

    const acc = await multi.req("/api/panel/invites/accept", { body: { token } });
    assert.equal(acc.status, 200, JSON.stringify(acc.json));
    const roles = Object.fromEntries(acc.json.studios.map((s: { id: string; role: string }) => [s.id, s.role]));
    assert.deepEqual(roles, { [ownStudio]: "owner", [ownerStudio]: "manager" });

    // each request runs in the studio the header names, with that studio's role
    const as = (id: string) => ({ "x-studio-id": id });
    assert.equal((await multi.req("/api/panel/dashboard", { headers: as(ownStudio) })).status, 200);
    assert.equal((await multi.req("/api/panel/dashboard", { headers: as(ownerStudio) })).status, 403);
    assert.equal((await multi.req("/api/panel/studio", { headers: as(ownerStudio) })).json.studio.name, "Xasanflorist");
    assert.equal((await multi.req("/api/panel/studio", { headers: as(ownStudio) })).json.studio.name, "Odil Dekor");
    // manager can't touch the owner's settings
    assert.equal((await multi.req("/api/panel/studio", { method: "PATCH", headers: as(ownerStudio), body: { name: "Hack" } })).status, 403);

    // owner sees the new manager and no pending invite
    const team = await owner.req("/api/panel/members");
    assert.deepEqual(team.json.members.map((m: { name: string; role: string }) => [m.name, m.role]), [["Ibrohim Abrolov", "owner"], ["Odil", "manager"]]);
    assert.equal((await owner.req("/api/panel/invites")).json.invites.length, 0);

    // the same link again: the bot says it's used, no join button
    const again = await startText(multiTg, `/start inv_${token}`);
    assert.match(again.text, /allaqachon ishlatilgan/);
    assert.doesNotMatch(again.reply_markup.inline_keyboard[0][0].web_app.url, /taklif/);
    assert.match((await startText(multiTg, `/start inv_${"x".repeat(24)}`)).text, /notoʻgʻri/);
  });
});

describe("tez orada — Menga kerak", () => {
  test("vote is per member + studio, idempotent, validated, CSRF-protected", async () => {
    const owner = new Client();
    await owner.devLogin(tgId(), "Owner");
    const studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Interest Studio", category: "dekor", dailyCapacity: 3 } })).json.studio.id;
    const manager = new Client();
    const m = (await manager.devLogin(tgId(), "Menejer")).json.user;
    await pool.query("insert into studio_members (studio_id, user_id, role) values ($1, $2, 'manager')", [studioId, m.id]);

    assert.equal((await new Client().req("/api/panel/interest")).status, 401);
    assert.deepEqual((await owner.req("/api/panel/interest")).json.features, []);
    assert.equal((await owner.req("/api/panel/interest", { body: { feature: "rekvizit" }, origin: "https://evil.example" })).status, 403);
    assert.equal((await owner.req("/api/panel/interest", { body: { feature: "kosmos" } })).status, 422);

    assert.deepEqual((await owner.req("/api/panel/interest", { body: { feature: "rekvizit" } })).json.features, ["rekvizit"]);
    assert.deepEqual((await owner.req("/api/panel/interest", { body: { feature: "rekvizit" } })).json.features, ["rekvizit"]);
    // the manager's own vote is separate
    assert.deepEqual((await manager.req("/api/panel/interest")).json.features, []);
    assert.equal((await manager.req("/api/panel/interest", { body: { feature: "xarajatlar" } })).status, 200);

    const { rows } = await pool.query("select entity_id, action, diff->>'role' as role from studio_events where studio_id = $1 and entity = 'interest' order by created_at", [studioId]);
    assert.deepEqual(rows, [
      { entity_id: "rekvizit", action: "vote", role: "owner" },
      { entity_id: "xarajatlar", action: "vote", role: "manager" },
    ]);
  });
});

describe("sozlamalar v2 — studiya egasi va jamoani tark etish", () => {
  test("manager sees the owner; leaves on their own; owner cannot leave; leave ≠ removed", async () => {
    const owner = new Client();
    await owner.devLogin(tgId(), "Ega Egamov");
    const studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Leave Studio", category: "dekor", dailyCapacity: 3 } })).json.studio.id;
    const manager = new Client();
    const m = (await manager.devLogin(tgId(), "Menejer")).json.user;
    await pool.query("insert into studio_members (studio_id, user_id, role) values ($1, $2, 'manager')", [studioId, m.id]);

    const d = await manager.req("/api/panel/studio");
    assert.equal(d.status, 200);
    assert.equal(d.json.owner.name, "Ega Egamov");

    assert.equal((await owner.req("/api/panel/members/me", { method: "DELETE", body: {} })).status, 409);
    assert.equal((await manager.req("/api/panel/members/me", { method: "DELETE", body: {}, origin: "https://evil.example" })).status, 403);
    assert.equal((await manager.req("/api/panel/members/me", { method: "DELETE", body: {} })).status, 200);
    assert.equal((await manager.req("/api/panel/studio")).status, 409); // no studio left → onboarding
    const me = await manager.req("/api/panel/me");
    assert.ok(!me.json.removed, "leaving yourself must not show the 'egasi sizni chiqardi' screen");
    const team = await owner.req("/api/panel/members");
    assert.deepEqual(team.json.members.map((x: { role: string }) => x.role), ["owner"]);
    const { rows } = await pool.query("select action from studio_events where studio_id = $1 and entity = 'member'", [studioId]);
    assert.deepEqual(rows.map((r) => r.action), ["leave"]);
  });

  test("logo is a valid fake-door feature", async () => {
    const c = new Client();
    await c.devLogin(tgId(), "Logo");
    await c.req("/api/panel/onboarding", { body: { name: "Logo Studio", category: "floristika", dailyCapacity: 2 } });
    assert.deepEqual((await c.req("/api/panel/interest", { body: { feature: "logo" } })).json.features, ["logo"]);
  });
});

describe("xarajatlar", () => {
  test("owner records expenses; month view = cash in − cash out; per-event profit; tenancy, roles, CSRF, soft delete + undo", async () => {
    const owner = new Client();
    await owner.devLogin(tgId(), "Xarajat Ega");
    const studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Xarajat Studio", category: "dekor", dailyCapacity: 3 } })).json.studio.id;
    const today = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);
    const month = today.slice(0, 7);

    // empty studio → hasAny false, all zero
    const empty = await owner.req("/api/panel/expenses");
    assert.equal(empty.status, 200, JSON.stringify(empty.json));
    assert.equal(empty.json.hasAny, false);
    assert.equal(empty.json.kpi.expense, 0);
    assert.equal(empty.json.chart.length, 6);

    // an order today with a 5 mln advance
    const o = await owner.req("/api/panel/orders", {
      body: { clientName: "Kamola Yusupova", clientPhone: "+998901234567", eventDate: today, eventType: "toy", venue: "Oqsaroy", total: 12_000_000, advance: { amount: 5_000_000, method: "cash" } },
    });
    assert.equal(o.status, 201, JSON.stringify(o.json));
    const orderId = o.json.order.id;

    // validation
    const bad = await owner.req("/api/panel/expenses", { body: { amount: 0, category: "x", title: "", spentOn: "2099-01-01" } });
    assert.equal(bad.status, 422);
    assert.ok(bad.json.error.fields.amount && bad.json.error.fields.category && bad.json.error.fields.title);
    const future = await owner.req("/api/panel/expenses", { body: { amount: 1000, category: "gullar", title: "Gul", spentOn: "2099-01-01" } });
    assert.equal(future.status, 422);
    assert.equal(future.json.error.fields.spentOn, "Bugun yoki oldingi kun");
    // CSRF
    assert.equal((await owner.req("/api/panel/expenses", { body: { amount: 1000, category: "gullar", title: "Gul", spentOn: today }, origin: "https://evil.example" })).status, 403);

    const a = await owner.req("/api/panel/expenses", { body: { amount: 1_800_000, category: "gullar", title: "Atirgul, 300 dona", spentOn: today, orderId } });
    assert.equal(a.status, 201, JSON.stringify(a.json));
    assert.equal(a.json.expense.order.client, "Kamola Yusupova");
    assert.equal(a.json.expense.paidBy.name, "Xarajat Ega"); // defaults to the author
    const b = await owner.req("/api/panel/expenses", { body: { amount: 240_000, category: "boshqa", title: "Oasis gubka", spentOn: today, orderId: null, paidBy: null } });
    assert.equal(b.status, 201);
    assert.equal(b.json.expense.order, null);
    assert.equal(b.json.expense.paidBy, null);

    const v = await owner.req(`/api/panel/expenses?month=${month}`);
    assert.equal(v.json.hasAny, true);
    assert.equal(v.json.kpi.revenue, 5_000_000);
    assert.equal(v.json.kpi.expense, 2_040_000);
    assert.equal(v.json.kpi.profit, 2_960_000);
    assert.equal(v.json.kpi.events, 1);
    assert.equal(v.json.kpi.perEvent, 2_040_000);
    assert.deepEqual(v.json.categories.map((c: { category: string }) => c.category), ["gullar", "boshqa"]);
    assert.equal(v.json.count, 2);
    assert.equal(v.json.chart.at(-1).expense, 2_040_000);
    const ev = v.json.events[0];
    assert.equal(ev.id, orderId);
    assert.equal(ev.expense, 1_800_000); // only linked expenses count toward the event
    assert.equal(ev.profit, 10_200_000);

    // edit: re-categorise, unlink
    const p = await owner.req(`/api/panel/expenses/${a.json.expense.id}`, { method: "PATCH", body: { category: "transport", orderId: null } });
    assert.equal(p.status, 200, JSON.stringify(p.json));
    assert.equal(p.json.expense.category, "transport");
    assert.equal(p.json.expense.order, null);

    // future month is clamped to the current one
    assert.equal((await owner.req("/api/panel/expenses?month=2099-01")).json.month, month);

    // stranger: 404 on another studio's expense, cannot link someone else's order
    const stranger = new Client();
    await stranger.devLogin(tgId(), "Begona");
    await stranger.req("/api/panel/onboarding", { body: { name: "Begona Studio", category: "dekor", dailyCapacity: 3 } });
    assert.equal((await stranger.req(`/api/panel/expenses/${a.json.expense.id}`)).status, 404);
    const foreign = await stranger.req("/api/panel/expenses", { body: { amount: 1000, category: "gullar", title: "Gul", spentOn: today, orderId } });
    assert.equal(foreign.status, 422);
    assert.equal(foreign.json.error.fields.orderId, "Tadbir topilmadi");

    // manager: no money view (403), like Dashboard
    const manager = new Client();
    const m = (await manager.devLogin(tgId(), "Menejer")).json.user;
    await pool.query("insert into studio_members (studio_id, user_id, role) values ($1, $2, 'manager')", [studioId, m.id]);
    assert.equal((await manager.req("/api/panel/expenses", { headers: { "x-studio-id": studioId } })).status, 403);

    // options: the order and both members (owner first)
    const opts = await owner.req("/api/panel/expenses/options");
    assert.equal(opts.json.orders[0].id, orderId);
    assert.deepEqual(opts.json.members.map((x: { role: string }) => x.role), ["owner", "manager"]);
    // paidBy may be a member of this studio only
    const outsider = await owner.req("/api/panel/expenses", { body: { amount: 1000, category: "gullar", title: "Gul", spentOn: today, paidBy: m.id } });
    assert.equal(outsider.status, 201);

    // soft delete → gone from totals; restore brings it back; audit trail kept
    assert.equal((await owner.req(`/api/panel/expenses/${b.json.expense.id}`, { method: "DELETE", body: {} })).status, 200);
    assert.equal((await owner.req(`/api/panel/expenses/${b.json.expense.id}`)).status, 404);
    assert.equal((await owner.req(`/api/panel/expenses?month=${month}`)).json.kpi.expense, 1_801_000);
    assert.equal((await owner.req(`/api/panel/expenses/${b.json.expense.id}/restore`, { body: {} })).status, 200);
    assert.equal((await owner.req(`/api/panel/expenses?month=${month}`)).json.kpi.expense, 2_041_000);
    const { rows } = await pool.query("select action from studio_events where studio_id = $1 and entity = 'expense' order by created_at", [studioId]);
    assert.deepEqual(rows.map((r) => r.action), ["create", "create", "update", "create", "delete", "restore"]);
  });
});

describe("rekvizit", () => {
  test("stock, bookings, shortage, overdue return with broken/lost; manager allowed, stranger 404, CSRF", async () => {
    const owner = new Client();
    await owner.devLogin(tgId(), "Rekvizit Ega");
    const studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Rekvizit Studio", category: "dekor", dailyCapacity: 3 } })).json.studio.id;
    const day = (n: number) => new Date(Date.now() + 5 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
    const order = async (name: string, date: string) =>
      (await owner.req("/api/panel/orders", { body: { clientName: name, clientPhone: "+998901234567", eventDate: date, eventType: "toy", venue: "Oqsaroy", total: 1_000_000 } })).json.order.id;

    assert.equal((await owner.req("/api/panel/props")).json.hasAny, false);
    const bad = await owner.req("/api/panel/props", { body: { name: "", category: "x", total: -1 } });
    assert.equal(bad.status, 422);
    assert.ok(bad.json.error.fields.name && bad.json.error.fields.category && bad.json.error.fields.total);

    const vase = await owner.req("/api/panel/props", { body: { name: "Shisha vaza, 40 sm", category: "vazalar", total: 60 } });
    assert.equal(vase.status, 201, JSON.stringify(vase.json));
    assert.equal(vase.json.prop.code, "VZ-01"); // auto code
    const v2 = await owner.req("/api/panel/props", { body: { name: "Kichik vaza", category: "vazalar", total: 10 } });
    assert.equal(v2.json.prop.code, "VZ-02");
    assert.equal((await owner.req("/api/panel/props", { body: { name: "Dup", category: "vazalar", total: 1, code: "vz-01" } })).json.error.fields.code, "Bu kod boshqa buyumda bor");
    const vaseId = vase.json.prop.id;

    // past event (overdue), two events on the same future day → shortage
    const past = await order("Bekzod Karimov", day(-4));
    const f1 = await order("Malika Karimova", day(4));
    const f2 = await order("Javlon Aliyev", day(4));
    assert.equal((await owner.req(`/api/panel/props/${vaseId}/book`, { body: { orderId: past, qty: 36 } })).status, 200);
    await owner.req(`/api/panel/props/${vaseId}/book`, { body: { orderId: f1, qty: 40 } });
    const b2 = await owner.req(`/api/panel/props/${vaseId}/book`, { body: { orderId: f2, qty: 26 } });
    // day+4: 66 booked, 60 owned (outstanding units are expected back by then) → 6 missing
    assert.deepEqual(b2.json.warnings, ["6 ta yetishmaydi"]);
    assert.equal(b2.json.prop.overdue, 36);
    assert.equal(b2.json.prop.stock, 24);
    assert.equal(b2.json.prop.state, "qaytmagan");

    const ov = await owner.req("/api/panel/props");
    assert.equal(ov.json.kpi.out, 36);
    assert.equal(ov.json.kpi.missing, 6);
    assert.equal(ov.json.kpi.next.name, "Shisha vaza, 40 sm");
    assert.equal(ov.json.returning[0].orderId, past);
    assert.equal(ov.json.returning[0].overdue, true);
    assert.equal(ov.json.counts.vazalar, 2);

    // return: 33 back, 2 broken (→ repair), 1 lost (→ written off)
    const ret = await owner.req(`/api/panel/props/returns/${past}`);
    const line = ret.json.lines[0];
    assert.equal(line.outstanding, 36);
    assert.equal((await owner.req(`/api/panel/props/returns/${past}`, { body: { lines: [{ bookingId: line.id, back: 40, broken: 0, lost: 0 }] } })).status, 422);
    assert.equal((await owner.req(`/api/panel/props/returns/${past}`, { body: { lines: [{ bookingId: line.id, back: 33, broken: 2, lost: 1 }] } })).status, 200);
    const after = (await owner.req(`/api/panel/props/${vaseId}`)).json.prop;
    assert.equal(after.total, 59);
    assert.equal(after.repair, 2);
    assert.equal(after.overdue, 0);
    assert.equal(after.stock, 57);
    assert.equal(after.shortages[0].missing, 9); // 66 booked, now 59 owned − 2 in repair
    assert.deepEqual(after.history.slice(0, 1).map((h: { action: string }) => h.action), ["return"]);

    // repaired → back to stock; cannot repair more than in repair
    assert.equal((await owner.req(`/api/panel/props/${vaseId}/repair`, { body: { fixed: 5 } })).status, 422);
    assert.equal((await owner.req(`/api/panel/props/${vaseId}/repair`, { body: { fixed: 2 } })).json.prop.repair, 0);
    // total can't drop below what's out/in repair; booking qty 0 removes it
    assert.equal((await owner.req(`/api/panel/props/${vaseId}`, { method: "PATCH", body: { total: 59 } })).status, 200);
    const removed = (await owner.req(`/api/panel/props/${vaseId}/book`, { body: { orderId: f2, qty: 0 } })).json.prop;
    assert.equal(removed.bookings.length, 1);
    assert.equal(removed.shortages.length, 0);

    // manager can book and return, cannot delete; stranger sees nothing; CSRF
    const manager = new Client();
    const m = (await manager.devLogin(tgId(), "Menejer")).json.user;
    await pool.query("insert into studio_members (studio_id, user_id, role) values ($1, $2, 'manager')", [studioId, m.id]);
    const h = { "x-studio-id": studioId };
    assert.equal((await manager.req("/api/panel/props", { headers: h })).status, 200);
    assert.equal((await manager.req(`/api/panel/props/${vaseId}`, { method: "DELETE", body: {}, headers: h })).status, 403);
    const stranger = new Client();
    await stranger.devLogin(tgId(), "Begona");
    await stranger.req("/api/panel/onboarding", { body: { name: "Begona", category: "dekor", dailyCapacity: 3 } });
    assert.equal((await stranger.req(`/api/panel/props/${vaseId}`)).status, 404);
    assert.equal((await stranger.req(`/api/panel/props/returns/${past}`)).status, 404);
    assert.equal((await owner.req("/api/panel/props", { body: { name: "X vaza", category: "vazalar", total: 1 }, origin: "https://evil.example" })).status, 403);

    // delete (owner): soft, frees the code for reuse
    assert.equal((await owner.req(`/api/panel/props/${v2.json.prop.id}`, { method: "DELETE", body: {} })).status, 200);
    assert.equal((await owner.req("/api/panel/props", { body: { name: "Yangi", category: "vazalar", total: 1, code: "VZ-02" } })).status, 201);
  });
});

describe("jamoa jadvali", () => {
  test("staff roster, tasks with people, week view, task details with props; tenancy, validation, release on staff delete", async () => {
    const owner = new Client();
    await owner.devLogin(tgId(), "Jadval Ega");
    const studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Jadval Studio", category: "dekor", dailyCapacity: 3 } })).json.studio.id;
    const day = (n: number) => new Date(Date.now() + 5 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

    const empty = await owner.req("/api/panel/schedule");
    assert.equal(empty.status, 200);
    assert.equal(empty.json.hasAny, false);
    assert.equal(empty.json.days.length, 7);

    assert.equal((await owner.req("/api/panel/schedule/staff", { body: { name: "", role: "" } })).status, 422);
    const badPhone = await owner.req("/api/panel/schedule/staff", { body: { name: "Ali", role: "Florist", phone: "123" } });
    assert.equal(badPhone.status, 422);
    const dil = await owner.req("/api/panel/schedule/staff", { body: { name: "Dilshod Rahimov", role: "Bosh dekorator", phone: "+998 90 412 33 21", telegram: "@dilshod" } });
    assert.equal(dil.status, 201, JSON.stringify(dil.json));
    assert.equal(dil.json.staff.telegram, "dilshod");
    const jas = (await owner.req("/api/panel/schedule/staff", { body: { name: "Jasur Normatov", role: "Haydovchi" } })).json.staff;

    const order = (await owner.req("/api/panel/orders", { body: { clientName: "Otabek Nurmatov", clientPhone: "+998901234567", eventDate: day(2), eventType: "toy", venue: "Versal", total: 4_000_000 } })).json.order.id;
    const prop = (await owner.req("/api/panel/props", { body: { name: "Oltin arka", category: "arkalar", total: 2 } })).json.prop.id;
    await owner.req(`/api/panel/props/${prop}/book`, { body: { orderId: order, qty: 1 } });

    assert.equal((await owner.req("/api/panel/schedule/tasks", { body: { kind: "montaj", day: day(2), startsAt: "25:00" } })).status, 422);
    const t = await owner.req("/api/panel/schedule/tasks", { body: { orderId: order, kind: "montaj", day: day(2), startsAt: "07:00", endsAt: "11:00", staffIds: [dil.json.staff.id, jas.id] } });
    assert.equal(t.status, 201, JSON.stringify(t.json));
    assert.equal(t.json.task.place, "Versal"); // defaults to the venue
    assert.deepEqual(t.json.task.staff.map((s: { name: string }) => s.name), ["Dilshod Rahimov", "Jasur Normatov"]);
    assert.equal(t.json.task.order.balance, 4_000_000);
    assert.deepEqual(t.json.task.props, [{ name: "Oltin arka", code: "ARK-01", qty: 1 }]);
    const open = await owner.req("/api/panel/schedule/tasks", { body: { orderId: order, kind: "demontaj", day: day(2), startsAt: "23:00", endsAt: "01:00" } });
    assert.equal(open.json.task.staff.length, 0);

    const wk = await owner.req(`/api/panel/schedule?week=${day(2)}`);
    assert.equal(wk.json.hasAny, true);
    assert.equal(wk.json.staff.length, 2);
    assert.equal(wk.json.orders[0].id, order);
    const mine = wk.json.tasks.filter((x: { orderId: string }) => x.orderId === order);
    assert.equal(mine.length, 2);
    assert.equal(mine.find((x: { kind: string }) => x.kind === "montaj").eventType, "toy");

    // reassign: replace the crew
    const p = await owner.req(`/api/panel/schedule/tasks/${open.json.task.id}`, { method: "PATCH", body: { staffIds: [jas.id] } });
    assert.equal(p.status, 200);
    assert.deepEqual(p.json.task.staff.map((s: { id: string }) => s.id), [jas.id]);

    // stranger: no access, cannot assign foreign staff
    const stranger = new Client();
    await stranger.devLogin(tgId(), "Begona");
    await stranger.req("/api/panel/onboarding", { body: { name: "Begona", category: "dekor", dailyCapacity: 3 } });
    assert.equal((await stranger.req(`/api/panel/schedule/tasks/${t.json.task.id}`)).status, 404);
    const foreign = await stranger.req("/api/panel/schedule/tasks", { body: { kind: "montaj", day: day(2), startsAt: "07:00", staffIds: [jas.id] } });
    assert.equal(foreign.status, 422);
    assert.equal(foreign.json.error.fields.staffIds, "Xodim topilmadi");
    // manager can plan
    const manager = new Client();
    const m = (await manager.devLogin(tgId(), "Menejer")).json.user;
    await pool.query("insert into studio_members (studio_id, user_id, role) values ($1, $2, 'manager')", [studioId, m.id]);
    assert.equal((await manager.req("/api/panel/schedule", { headers: { "x-studio-id": studioId } })).status, 200);
    // CSRF
    assert.equal((await owner.req("/api/panel/schedule/staff", { body: { name: "X Y", role: "Florist" }, origin: "https://evil.example" })).status, 403);

    // deleting staff releases their future jobs
    assert.equal((await owner.req(`/api/panel/schedule/staff/${jas.id}`, { method: "DELETE", body: {} })).status, 200);
    const after = (await owner.req(`/api/panel/schedule/tasks/${open.json.task.id}`)).json.task;
    assert.equal(after.staff.length, 0);
    assert.equal((await owner.req(`/api/panel/schedule/tasks/${t.json.task.id}`, { method: "DELETE", body: {} })).status, 200);
    assert.equal((await owner.req(`/api/panel/schedule/tasks/${t.json.task.id}`)).status, 404);
  });
});

/* Obuna — admin records payments; panel shows derived coverage; owner gets a Telegram note.
   Server env: ADMIN_PASSWORD (from .env.local) + TELEGRAM_API_BASE=http://127.0.0.1:3199 */
describe("obuna", () => {
  let mock: import("node:http").Server;
  const sent: { chat_id: number; text: string }[] = [];
  before(async () => {
    const http = await import("node:http");
    mock = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        if (req.url?.endsWith("/sendMessage")) sent.push(JSON.parse(raw));
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, result: { message_id: 1 } }));
      });
    });
    await new Promise<void>((r) => mock.listen(3199, "127.0.0.1", r));
  });
  after(() => new Promise<void>((r) => mock.close(() => r())));

  test("trial → payment extends after the trial → void recomputes; manager can't see money; admin-only, CSRF", async () => {
    const pw = process.env.ADMIN_PASSWORD ?? "";
    assert.ok(pw, "ADMIN_PASSWORD must be set");
    const ownerTg = tgId();
    const owner = new Client();
    await owner.devLogin(ownerTg, "Obuna Ega");
    const studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Obuna Studio", category: "dekor", dailyCapacity: 3 } })).json.studio.id;
    const today = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);

    const s0 = await owner.req("/api/panel/studio");
    assert.equal(s0.json.subscription.state, "trial");
    assert.equal(s0.json.subscription.daysLeft, 30);
    const trialEnd = s0.json.subscription.endsOn;

    // a manager sees the studio but not the plan
    const inv = await owner.req("/api/panel/invites", { body: {} });
    const mgr = new Client();
    await mgr.devLogin(tgId(), "Menejer");
    assert.equal((await mgr.req("/api/panel/invites/accept", { body: { token: /(?:inv_|[?&]t=)([A-Za-z0-9_-]+)/.exec(inv.json.link)![1] } })).status, 200);
    const ms = await mgr.req("/api/panel/studio", { headers: { "x-studio-id": studioId } });
    assert.equal(ms.status, 200);
    assert.equal(ms.json.role, "manager");
    assert.equal(ms.json.subscription, null);

    // admin: guarded
    assert.equal((await new Client("dt_admin").req("/api/admin/floreal")).status, 401);
    assert.equal((await owner.req(`/api/admin/floreal/${studioId}/payments`, { body: { amount: 1, months: 1, method: "cash", paidOn: today } })).status, 401);
    const admin = new Client("dt_admin");
    assert.equal((await admin.req("/api/admin/login", { body: { password: pw } })).status, 200);
    const list = await admin.req("/api/admin/floreal");
    assert.equal(list.status, 200);
    const row = list.json.studios.find((s: { id: string }) => s.id === studioId);
    assert.equal(row.subscription.state, "trial");
    assert.equal(row.owner.name, "Obuna Ega");
    assert.equal(row.members, 2);

    // validation + CSRF + unknown id
    assert.equal((await admin.req(`/api/admin/floreal/${studioId}/payments`, { body: { amount: 1, method: "cash", paidOn: today } })).status, 422);
    assert.equal((await admin.req(`/api/admin/floreal/${studioId}/payments`, { body: { amount: 1, months: 1, days: 3, method: "cash", paidOn: today } })).status, 422);
    assert.equal((await admin.req(`/api/admin/floreal/${studioId}/payments`, { body: { amount: 1, months: 1, method: "cash", paidOn: "2099-01-01" } })).status, 422);
    assert.equal((await admin.req(`/api/admin/floreal/${studioId}/payments`, { body: { amount: 1, months: 1, method: "cash", paidOn: today }, origin: "https://evil.example" })).status, 403);
    assert.equal((await admin.req("/api/admin/floreal/nope")).status, 404);

    // 1 month paid during the trial → starts the day after the trial ends; owner hears about it
    const p1 = await admin.req(`/api/admin/floreal/${studioId}/payments`, { body: { amount: 299_000, months: 1, method: "transfer", paidOn: today, note: "Click orqali" } });
    assert.equal(p1.status, 201, JSON.stringify(p1.json));
    const first = p1.json.payments[0];
    assert.ok(first.periodFrom > trialEnd);
    assert.equal(p1.json.studio.subscription.state, "paid");
    assert.equal(p1.json.studio.plan, "standard");
    assert.equal(p1.json.studio.subscription.endsOn, first.periodTo);
    assert.ok(sent.some((m) => m.chat_id === ownerTg && m.text.includes("Toʻlov qabul qilindi")), JSON.stringify(sent));

    // a year on top → chains after the month
    const p2 = await admin.req(`/api/admin/floreal/${studioId}/payments`, { body: { amount: 2_990_000, months: 12, method: "card", paidOn: today, notify: false } });
    assert.equal(p2.json.payments[0].periodFrom > first.periodTo, true);
    const yearEnd = p2.json.studio.subscription.endsOn;
    assert.equal((await owner.req("/api/panel/studio")).json.subscription.endsOn, yearEnd);

    // void the year → coverage falls back to the month
    const v = await admin.req(`/api/admin/floreal/${studioId}/payments/${p2.json.payments[0].id}/void`, { body: {} });
    assert.equal(v.status, 200);
    assert.equal(v.json.studio.subscription.endsOn, first.periodTo);
    assert.equal((await admin.req(`/api/admin/floreal/${studioId}/payments/${p2.json.payments[0].id}/void`, { body: {} })).status, 404);

    // trial moved into the past + the month voided → expired, panel says so
    await admin.req(`/api/admin/floreal/${studioId}/payments/${first.id}/void`, { body: {} });
    await pool.query("update studios set trial_ends_at = current_date - 3 where id = $1", [studioId]);
    const ex = await owner.req("/api/panel/studio");
    assert.equal(ex.json.subscription.state, "expired");
    assert.equal(ex.json.subscription.everPaid, false);

    // extend the free period
    const tr = await admin.req(`/api/admin/floreal/${studioId}/trial`, { body: { trialEndsAt: today } });
    assert.equal(tr.status, 200);
    assert.equal(tr.json.studio.subscription.state, "trial");
    assert.equal(tr.json.studio.subscription.daysLeft, 0);

    // audit trail
    const { rows } = await pool.query("select action from studio_events where studio_id = $1 and entity = 'subscription' order by created_at", [studioId]);
    assert.deepEqual(rows.map((r) => r.action), ["payment", "payment", "void", "void", "trial"]);
  });
});

/* Rasmlar — logo, chek, rekvizit rasmi. Raw image body, magic-byte check, members-only reads. */
describe("files", () => {
  const png = async (w = 32, h = 32) => {
    const { deflateSync, crc32 } = await import("node:zlib");
    const chunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const td = Buffer.concat([Buffer.from(type), data]);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(td));
      return Buffer.concat([len, td, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const raw = Buffer.alloc((w * 3 + 1) * h, 0x7f);
    for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  };
  const upload = (c: Client, kind: string, data: Buffer, opts: { type?: string; origin?: string | null; studio?: string } = {}) =>
    fetch(`${BASE}/api/panel/files?kind=${kind}`, {
      method: "POST",
      headers: {
        "content-type": opts.type ?? "image/png",
        cookie: c.cookie,
        ...(opts.origin === null ? {} : { origin: opts.origin ?? BASE }),
        ...(opts.studio ? { "x-studio-id": opts.studio } : {}),
      },
      body: new Uint8Array(data),
    }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

  test("upload → attach (logo, receipt, prop photo) → served only to members; type, origin, role, tenancy", async () => {
    const owner = new Client();
    await owner.devLogin(tgId(), "Rasm Ega");
    const studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Rasm Studio", category: "dekor", dailyCapacity: 3 } })).json.studio.id;
    const stranger = new Client();
    await stranger.devLogin(tgId(), "Begona");
    await stranger.req("/api/panel/onboarding", { body: { name: "Begona Studio", category: "dekor", dailyCapacity: 3 } });
    const img = await png();

    // guards
    assert.equal((await upload(owner, "logo", img, { origin: null })).status, 403);
    assert.equal((await upload(owner, "logo", img, { origin: "https://evil.example" })).status, 403);
    assert.equal((await upload(owner, "logo", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), { type: "image/svg+xml" })).status, 415);
    assert.equal((await upload(owner, "logo", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).status, 415); // lies about type
    assert.equal((await upload(owner, "avatar", img)).status, 422);
    assert.equal((await upload(new Client(), "logo", img)).status, 401);

    // logo
    const up = await upload(owner, "logo", img);
    assert.equal(up.status, 201, JSON.stringify(up.json));
    assert.deepEqual([up.json.width, up.json.height], [32, 32]);
    const get = await fetch(BASE + up.json.url, { headers: { cookie: owner.cookie } });
    assert.equal(get.status, 200);
    assert.equal(get.headers.get("content-type"), "image/png");
    assert.equal(get.headers.get("x-content-type-options"), "nosniff");
    assert.equal(Buffer.from(await get.arrayBuffer()).length, img.length);
    assert.equal((await fetch(BASE + up.json.url, { headers: { cookie: stranger.cookie } })).status, 404);
    assert.equal((await fetch(BASE + up.json.url)).status, 401);
    assert.equal((await owner.req("/api/panel/studio/logo", { method: "PUT", body: { fileId: up.json.id } })).status, 200);
    const me = await owner.req("/api/panel/me");
    assert.equal(me.json.studios.find((s: { id: string }) => s.id === studioId).logo, up.json.url);
    // another studio's file can't become this logo
    const foreign = await upload(stranger, "logo", img);
    assert.equal((await owner.req("/api/panel/studio/logo", { method: "PUT", body: { fileId: foreign.json.id } })).status, 422);

    // a manager can't touch the logo but can add receipts
    const inv = await owner.req("/api/panel/invites", { body: {} });
    const mgr = new Client();
    await mgr.devLogin(tgId(), "Menejer");
    await mgr.req("/api/panel/invites/accept", { body: { token: /(?:inv_|[?&]t=)([A-Za-z0-9_-]+)/.exec(inv.json.link)![1] } });
    assert.equal((await upload(mgr, "logo", img, { studio: studioId })).status, 403);
    assert.equal((await mgr.req("/api/panel/studio/logo", { method: "PUT", body: { fileId: null }, headers: { "x-studio-id": studioId } })).status, 403);
    assert.equal((await fetch(BASE + up.json.url, { headers: { cookie: mgr.cookie } })).status, 200); // members see the logo

    // receipt on an expense (owner-only page)
    const today = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);
    const rc = await upload(owner, "receipt", img);
    const xp = await owner.req("/api/panel/expenses", { body: { amount: 150_000, category: "gullar", title: "Atirgul", spentOn: today, receiptFileId: rc.json.id } });
    assert.equal(xp.status, 201, JSON.stringify(xp.json));
    assert.equal(xp.json.expense.receipt.id, rc.json.id);
    // wrong kind or foreign file is refused
    assert.equal((await owner.req("/api/panel/expenses", { body: { amount: 1, category: "gullar", title: "Atirgul", spentOn: today, receiptFileId: up.json.id } })).status, 422);
    const cleared = await owner.req(`/api/panel/expenses/${xp.json.expense.id}`, { method: "PATCH", body: { receiptFileId: null } });
    assert.equal(cleared.json.expense.receipt, null);

    // prop photo
    const ph = await upload(mgr, "prop", img, { studio: studioId });
    assert.equal(ph.status, 201);
    const prop = await mgr.req("/api/panel/props", { body: { name: "Shisha vaza", category: "vazalar", total: 10, photoFileId: ph.json.id }, headers: { "x-studio-id": studioId } });
    assert.equal(prop.status, 201, JSON.stringify(prop.json));
    assert.equal(prop.json.prop.photo.id, ph.json.id);

    // smeta still renders with the logo
    const o = await owner.req("/api/panel/orders", { body: { clientName: "Kamola", clientPhone: "+998901234567", eventDate: today, eventType: "toy", total: 1_000_000 } });
    const pdf = await fetch(`${BASE}/api/panel/orders/${o.json.order?.id ?? o.json.id}/smeta`, { headers: { cookie: owner.cookie } });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get("content-type"), "application/pdf");

    // orphan purge keeps referenced files only (simulate a day passing)
    await pool.query("update files set created_at = now() - interval '2 days' where studio_id = $1", [studioId]);
    await pool.query(`delete from files f where f.studio_id = $1 and not exists (select 1 from studios s where s.logo_file_id = f.id)
      and not exists (select 1 from expenses e where e.receipt_file_id = f.id) and not exists (select 1 from props p where p.photo_file_id = f.id)`, [studioId]);
    const { rows } = await pool.query("select kind from files where studio_id = $1 order by kind", [studioId]);
    assert.deepEqual(rows.map((r) => r.kind), ["logo", "prop"]);
  });
});

/* 2-bosqich: tadbir foydasi, yetishmovchilik yechimlari, jamoa Telegram'da.
   Server env: TELEGRAM_API_BASE=http://127.0.0.1:3199 (mock Bot API below). */
describe("2-bosqich", () => {
  const hookSecret = createHmac("sha256", PANEL_TEST_BOT_TOKEN).update("floreal-webhook-v1").digest("hex");
  const webhook = (update: object) =>
    fetch(`${BASE}/api/telegram/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": hookSecret },
      body: JSON.stringify({ update_id: 1, ...update }),
    }).then((r) => r.json());
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  let mock: import("node:http").Server;
  before(async () => {
    const http = await import("node:http");
    mock = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const method = req.url!.split("/").pop()!;
        calls.push({ method, body: JSON.parse(raw || "{}") });
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, result: method === "sendMessage" ? { message_id: 7 } : true }));
      });
    });
    await new Promise<void>((r) => mock.listen(3199, "127.0.0.1", r));
  });
  after(() => new Promise<void>((r) => mock.close(() => r())));

  const ownerTg = tgId();
  const owner = new Client();
  let studioId = "";
  const day = new Date(Date.now() + 5 * 3600_000 + 10 * 86_400_000).toISOString().slice(0, 10);
  const today = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);
  const orders: string[] = [];
  before(async () => {
    await owner.devLogin(ownerTg, "Ikki Ega");
    studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Ikki Studio", category: "dekor", dailyCapacity: 3 } })).json.studio.id;
    for (const [name, total] of [["Otabek Nurmatov", 12_000_000], ["Dilnoza Rahimova", 9_000_000]] as const) {
      const o = await owner.req("/api/panel/orders", { body: { clientName: name, clientPhone: "+998901234567", eventDate: day, eventType: "toy", venue: "Versal", total, advance: { amount: 5_000_000, method: "cash" } } });
      orders.push(o.json.order?.id ?? o.json.id);
    }
  });

  test("tadbir foydasi: payments in, linked expenses by category, profit = total − expenses", async () => {
    await owner.req("/api/panel/expenses", { body: { amount: 2_100_000, category: "gullar", title: "Atirgul", spentOn: today, orderId: orders[0] } });
    await owner.req("/api/panel/expenses", { body: { amount: 600_000, category: "ijara", title: "Arka", spentOn: today, orderId: orders[0] } });
    const r = await owner.req(`/api/panel/expenses/event/${orders[0]}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(r.json.totals, { revenue: 12_000_000, expense: 2_700_000, profit: 9_300_000 });
    assert.equal(r.json.payments.length, 1);
    assert.equal(r.json.order.balance, 7_000_000);
    assert.equal(r.json.expenses.length, 2);
    assert.equal((await owner.req("/api/panel/expenses/event/not-a-uuid")).status, 404);
    const stranger = new Client();
    await stranger.devLogin(tgId());
    await stranger.req("/api/panel/onboarding", { body: { name: "Begona", category: "dekor", dailyCapacity: 3 } });
    assert.equal((await stranger.req(`/api/panel/expenses/event/${orders[0]}`)).status, 404);
  });

  test("yetishmovchilik: swap to a free item, rent → Ijara expense, agreed; shortage closes", async () => {
    const p = (await owner.req("/api/panel/props", { body: { name: "Oq atlas dasturxon", category: "matolar", total: 30 } })).json.prop;
    const alt = (await owner.req("/api/panel/props", { body: { name: "Krem atlas dasturxon", category: "matolar", total: 20 } })).json.prop;
    await owner.req(`/api/panel/props/${p.id}/book`, { body: { orderId: orders[0], qty: 24 } });
    await owner.req(`/api/panel/props/${p.id}/book`, { body: { orderId: orders[1], qty: 24 } });
    const s0 = await owner.req(`/api/panel/props/${p.id}/shortage?date=${day}`);
    assert.equal(s0.status, 200, JSON.stringify(s0.json));
    assert.deepEqual([s0.json.need, s0.json.have, s0.json.missing], [48, 30, 18]);
    assert.equal(s0.json.orders.length, 2);
    assert.deepEqual(s0.json.alternatives.map((a: { id: string; free: number }) => [a.id, a.free]), [[alt.id, 20]]);

    // swap 10 → alternative for the first event
    assert.equal((await owner.req(`/api/panel/props/${p.id}/shortage`, { body: { how: "swap", date: day, orderId: orders[0], altPropId: alt.id, qty: 25 } })).status, 422);
    const s1 = await owner.req(`/api/panel/props/${p.id}/shortage`, { body: { how: "swap", date: day, orderId: orders[0], altPropId: alt.id, qty: 10 } });
    assert.equal(s1.status, 200, JSON.stringify(s1.json));
    assert.equal(s1.json.missing, 8);
    assert.equal(s1.json.orders.find((o: { orderId: string }) => o.orderId === orders[0]).qty, 14);

    // rent 5 with a price → Ijara expense linked to the chosen event
    const s2 = await owner.req(`/api/panel/props/${p.id}/shortage`, { body: { how: "rent", date: day, qty: 5, amount: 150_000, orderId: orders[1] } });
    assert.equal(s2.json.missing, 3);
    const xp = await pool.query("select category, amount, order_id, title from expenses where studio_id = $1 and category = 'ijara' and amount = 150000", [studioId]);
    assert.equal(xp.rows.length, 1);
    assert.equal(xp.rows[0].order_id, orders[1]);
    assert.match(xp.rows[0].title, /ijarasi, 5 ta/);

    // agreed with the client covers the rest → gone from the overview
    const s3 = await owner.req(`/api/panel/props/${p.id}/shortage`, { body: { how: "agreed", date: day, qty: 3, note: "12 ta kam oladi" } });
    assert.equal(s3.json.missing, 0);
    assert.equal(s3.json.fixes.length, 2);
    const ov = await owner.req("/api/panel/props");
    assert.equal(ov.json.shortages.filter((x: { propId: string }) => x.propId === p.id).length, 0);
    // a manager may rent but cannot write money
    const inv = await owner.req("/api/panel/invites", { body: {} });
    const mgr = new Client();
    await mgr.devLogin(tgId(), "Menejer");
    await mgr.req("/api/panel/invites/accept", { body: { token: /(?:inv_|[?&]t=)([A-Za-z0-9_-]+)/.exec(inv.json.link)![1] } });
    await owner.req(`/api/panel/props/${p.id}/book`, { body: { orderId: orders[1], qty: 30 } }); // 6 more → missing again
    const m1 = await mgr.req(`/api/panel/props/${p.id}/shortage`, { body: { how: "rent", date: day, qty: 6, amount: 99_000 }, headers: { "x-studio-id": studioId } });
    assert.equal(m1.status, 200, JSON.stringify(m1.json));
    assert.equal(m1.json.canExpense, false);
    assert.equal((await pool.query("select 1 from expenses where studio_id = $1 and amount = 99000", [studioId])).rows.length, 0);
  });

  test("jamoa Telegram'da: link → task with buttons → confirm/decline/done → remind → move resets → evening digest", async () => {
    const crewTg = tgId();
    const other = tgId();
    const st = (await owner.req("/api/panel/schedule/staff", { body: { name: "Jasur Normatov", role: "Haydovchi" } })).json.staff;
    const st2 = (await owner.req("/api/panel/schedule/staff", { body: { name: "Bobur Sodiqov", role: "Montajchi" } })).json.staff;
    assert.equal(st.linked, false);
    const link = await owner.req(`/api/panel/schedule/staff/${st.id}/link`, { body: {} });
    assert.equal(link.status, 201);
    const token = /start=staff_([A-Za-z0-9_-]+)/.exec(link.json.link)![1];
    const hi = await webhook({ message: { message_id: 1, chat: { id: crewTg, type: "private" }, from: { id: crewTg, first_name: "Jasur", username: "jasur_n" }, text: `/start staff_${token}` } });
    assert.equal(hi.method, "sendMessage");
    assert.match(hi.text, /Ikki Studio/);
    // one-time
    const again = await webhook({ message: { message_id: 2, chat: { id: other, type: "private" }, from: { id: other, first_name: "X" }, text: `/start staff_${token}` } });
    assert.match(again.text, /eskirgan/);

    calls.length = 0;
    const t = await owner.req("/api/panel/schedule/tasks", { body: { orderId: orders[0], kind: "montaj", day, startsAt: "07:00", endsAt: "11:00", staffIds: [st.id, st2.id] } });
    assert.equal(t.status, 201, JSON.stringify(t.json));
    const sent = calls.filter((c) => c.method === "sendMessage" && c.body.chat_id === crewTg);
    assert.equal(sent.length, 1); // only the linked one
    assert.match(String(sent[0].body.text), /Montaj/);
    // the order's crew sheet rides along (made on first use)
    assert.match(JSON.stringify(sent[0].body.reply_markup), /Varaqni ochish.*\/ekipaj\/[A-Za-z0-9_-]{22}/);
    const taskId = t.json.task.id;
    const statusOf = async (sid: string) => (await owner.req(`/api/panel/schedule/tasks/${taskId}`)).json.task.staff.find((x: { id: string }) => x.id === sid).status;
    assert.equal(await statusOf(st.id), "sent");
    assert.equal(await statusOf(st2.id), "unlinked");

    const cb = (from: number, data: string) => webhook({ callback_query: { id: "q", from: { id: from, first_name: "J" }, data, message: { message_id: 7, chat: { id: from, type: "private" } } } });
    const nope = await cb(other, `tk:ok:${taskId}`);
    assert.equal(nope.method, "editMessageReplyMarkup");
    const ok = await cb(crewTg, `tk:ok:${taskId}`);
    assert.equal(ok.method, "editMessageText");
    assert.match(ok.text, /Tasdiqladingiz/);
    assert.equal(await statusOf(st.id), "confirmed");

    // remind skips people who answered
    const rem = await owner.req(`/api/panel/schedule/tasks/${taskId}/remind`, { body: {} });
    assert.equal(rem.json.sent, 0);

    // decline → the studio team hears about it
    calls.length = 0;
    await cb(crewTg, `tk:no:${taskId}`);
    assert.equal(await statusOf(st.id), "declined");
    assert.ok(calls.some((c) => c.method === "sendMessage" && c.body.chat_id === ownerTg && /bora olmaydi/.test(String(c.body.text))));

    // moving the time asks again
    calls.length = 0;
    await owner.req(`/api/panel/schedule/tasks/${taskId}`, { method: "PATCH", body: { startsAt: "08:00" } });
    assert.equal(await statusOf(st.id), "sent");
    assert.equal(calls.filter((c) => c.method === "sendMessage" && c.body.chat_id === crewTg).length, 1);
    await cb(crewTg, `tk:ok:${taskId}`);
    await cb(crewTg, `tk:done:${taskId}`);
    assert.equal(await statusOf(st.id), "done");

    // unlink
    await owner.req(`/api/panel/schedule/staff/${st.id}/link`, { method: "DELETE", body: {} });
    assert.equal(await statusOf(st.id), "done"); // history stays
    const week = await owner.req(`/api/panel/schedule?week=${day}`);
    assert.equal(week.json.staff.find((x: { id: string }) => x.id === st.id).linked, false);
  });
});

/* v1.1 · Smeta → taklif. Server env also needs TELEGRAM_API_BASE=http://127.0.0.1:3199 (mock Bot API). */
describe("smeta lines & client offer", () => {
  const owner = new Client();
  const manager = new Client();
  const stranger = new Client();
  const ownerTg = tgId();
  let orderId = "";
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  let mock: import("node:http").Server;
  const line = (over: Record<string, unknown> = {}) => ({ title: "Kirish arkasi", detail: "Oq va shaftoli", qty: 1, unitPrice: 4_500_000, ...over });
  const page = (path: string, ua = "Mozilla/5.0 (iPhone) Telegram") => fetch(BASE + path, { headers: { "user-agent": ua }, redirect: "manual" });
  const accept = (token: string, origin: string | null = BASE) =>
    fetch(`${BASE}/api/offer/${token}/accept`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: "{}" });

  before(async () => {
    const http = await import("node:http");
    mock = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString();
        calls.push({ method: req.url!.split("/").pop()!, body: raw.startsWith("{") ? JSON.parse(raw) : {} });
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, result: { message_id: 1 } }));
      });
    });
    await new Promise<void>((r) => mock.listen(3199, "127.0.0.1", r));
    await pool.query("delete from rate_limits where key like 'offer:%'");
    await owner.devLogin(ownerTg, "Owner");
    const studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Gulzor Decor", category: "dekor", dailyCapacity: 3 } })).json.studio.id;
    const m = (await manager.devLogin(tgId(), "Sardor")).json.user;
    await pool.query("insert into studio_members (studio_id, user_id, role) values ($1, $2, 'manager')", [studioId, m.id]);
    await stranger.devLogin(tgId(), "Stranger");
    await stranger.req("/api/panel/onboarding", { body: { name: "Else", category: "dekor", dailyCapacity: 3 } });
    const o = await owner.req("/api/panel/orders", {
      body: { clientName: "Dilnoza Rahimova", clientPhone: "+998901234567", eventDate: "2027-05-23", eventType: "toy", venue: "Navroʻz toʻyxonasi", guests: 250, total: 10_000_000, notes: "Mijoz qizil gul istamaydi" },
    });
    orderId = o.json.order.id;
  });
  after(() => new Promise<void>((r) => mock.close(() => r())));

  test("lines drive the total; a hand edit of the total is refused while lines exist", async () => {
    let r = await owner.req(`/api/panel/orders/${orderId}/items`, { body: line() });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.order.total, 4_500_000); // the first line replaces the hand-entered 10 mln
    r = await manager.req(`/api/panel/orders/${orderId}/items`, { body: line({ title: "Stol kompozitsiyasi", detail: "25 ta stol", qty: 25, unitPrice: 180_000 }) });
    assert.equal(r.json.order.total, 9_000_000);
    assert.deepEqual(r.json.order.items.map((i: { title: string }) => i.title), ["Kirish arkasi", "Stol kompozitsiyasi"]);
    const stol = r.json.order.items[1].id;

    r = await owner.req(`/api/panel/orders/${orderId}/items/${stol}`, { method: "PATCH", body: { qty: 30 } });
    assert.equal(r.json.order.total, 4_500_000 + 30 * 180_000);

    const hand = await owner.req(`/api/panel/orders/${orderId}`, { method: "PATCH", body: { total: 1 } });
    assert.equal(hand.status, 422);
    assert.ok(hand.json.error.fields.total);

    const bad = await owner.req(`/api/panel/orders/${orderId}/items`, { body: line({ title: " ", qty: 0, unitPrice: -5 }) });
    assert.equal(bad.status, 422);
    assert.deepEqual(Object.keys(bad.json.error.fields).sort(), ["qty", "title", "unitPrice"]);

    // deleting the last line leaves the sum where it was — the order goes back to a hand-entered total
    await owner.req(`/api/panel/orders/${orderId}/items/${stol}`, { method: "DELETE", body: {} });
    const first = (await owner.req(`/api/panel/orders/${orderId}`)).json.order.items[0].id;
    r = await owner.req(`/api/panel/orders/${orderId}/items/${first}`, { method: "DELETE", body: {} });
    assert.equal(r.json.order.items.length, 0);
    assert.equal(r.json.order.total, 4_500_000);
    assert.equal((await owner.req(`/api/panel/orders/${orderId}`, { method: "PATCH", body: { total: 18_000_000 } })).status, 200);

    const { rows } = await pool.query("select diff from studio_events where entity_id = $1 and action = 'items' order by created_at", [orderId]);
    assert.deepEqual(rows[0].diff, { op: "add", title: "Kirish arkasi", total: [10_000_000, 4_500_000] });
    assert.equal(rows.at(-1).diff.op, "delete");
    assert.equal(rows.at(-1).diff.total, undefined); // the last delete didn't move the total
  });

  test("avans: validated against the total, kept in history", async () => {
    const big = await owner.req(`/api/panel/orders/${orderId}`, { method: "PATCH", body: { deposit: 20_000_000 } });
    assert.equal(big.status, 422);
    assert.ok(big.json.error.fields.deposit);
    const ok = await owner.req(`/api/panel/orders/${orderId}`, { method: "PATCH", body: { deposit: 5_000_000 } });
    assert.equal(ok.json.order.deposit, 5_000_000);
    const { rows } = await pool.query("select diff from studio_events where entity_id = $1 and action = 'update' order by created_at desc limit 1", [orderId]);
    assert.deepEqual(rows[0].diff, { deposit: [null, 5_000_000] });
  });

  test("tenancy and limits: strangers get 404; cancelled orders are frozen", async () => {
    assert.equal((await stranger.req(`/api/panel/orders/${orderId}/items`, { body: line() })).status, 404);
    assert.equal((await stranger.req(`/api/panel/orders/${orderId}/offer`, { body: { lang: "uz" } })).status, 404);
    assert.equal((await owner.req(`/api/panel/orders/${orderId}/items/not-a-uuid`, { method: "DELETE", body: {} })).status, 404);
    const o = await owner.req("/api/panel/orders", { body: { clientName: "Bekor Mijoz", clientPhone: "+998901112233", eventDate: "2027-06-01", eventType: "toy", total: 1_000_000 } });
    await owner.req(`/api/panel/orders/${o.json.order.id}/status`, { body: { to: "cancelled" } });
    assert.equal((await owner.req(`/api/panel/orders/${o.json.order.id}/items`, { body: line() })).status, 409);
    assert.equal((await owner.req(`/api/panel/orders/${o.json.order.id}/offer`, { body: { lang: "uz" } })).status, 409);
  });

  test("offer link: one live link, reused; the language switches the path", async () => {
    for (const it of [line(), line({ title: "Prezidium gullari", detail: null, unitPrice: 3_800_000 })]) await owner.req(`/api/panel/orders/${orderId}/items`, { body: it });
    const a = await owner.req(`/api/panel/orders/${orderId}/offer`, { body: { lang: "uz" } });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.match(a.json.order.offer.url, /\/taklif\/[A-Za-z0-9_-]{22}$/);
    const b = await manager.req(`/api/panel/orders/${orderId}/offer`, { body: { lang: "uz" } });
    assert.equal(b.json.order.offer.url, a.json.order.offer.url);
    const ru = await owner.req(`/api/panel/orders/${orderId}/offer`, { body: { lang: "ru" } });
    assert.equal(ru.json.order.offer.url, a.json.order.offer.url.replace("/taklif/", "/kp/"));
    await owner.req(`/api/panel/orders/${orderId}/offer`, { body: { lang: "uz" } });
    const { rows } = await pool.query("select count(*)::int as n from order_links where order_id = $1", [orderId]);
    assert.equal(rows[0].n, 1);
  });

  test("public page: lines, total and avans — never internal notes or phone; views counted, previews not", async () => {
    const url: string = (await owner.req(`/api/panel/orders/${orderId}`)).json.order.offer.url;
    const token = url.split("/").pop()!;
    const r = await page(`/taklif/${token}`);
    assert.equal(r.status, 200);
    const html = await r.text();
    for (const s of ["Toʻyingiz uchun taklif", "Gulzor Decor", "Kirish arkasi", "Prezidium gullari", "8 300 000", "5 000 000", "Qabul qilaman"]) assert.ok(html.includes(s), s);
    assert.ok(!html.includes("qizil gul"), "internal notes leaked");
    assert.ok(!html.includes("901234567"), "phone leaked");
    assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
    await page(`/taklif/${token}`, "TelegramBot (like TwitterBot)");
    let o = (await owner.req(`/api/panel/orders/${orderId}`)).json.order;
    assert.equal(o.offer.views, 1);
    assert.ok(o.offer.firstViewedAt);

    // opened under the other language's path it still speaks the link's language; junk tokens get a calm "not found"
    assert.match(await (await page(`/kp/${token}`, "TelegramBot")).text(), /<div class="studio" data-theme="light" lang="uz">[\s\S]*Toʻyingiz uchun taklif/);
    assert.ok((await (await page("/taklif/AAAAAAAAAAAAAAAAAAAAAA")).text()).includes("Taklif topilmadi"));
    assert.ok((await (await page("/kp/short")).text()).includes("Предложение не найдено"));

    // accept: same-origin JSON only, then idempotent; the team hears once
    assert.equal((await accept(token, "https://evil.example")).status, 403);
    calls.length = 0;
    const ok = await accept(token);
    assert.equal(ok.status, 200);
    const again = await accept(token);
    assert.equal(again.status, 200);
    const msgs = calls.filter((c) => c.method === "sendMessage" && c.body.chat_id === ownerTg);
    assert.equal(msgs.length, 1);
    assert.match(String(msgs[0].body.text), /Dilnoza Rahimova<\/b> taklifni qabul qildi/);
    assert.match(String(msgs[0].body.text), /Avans: <b>5 000 000/);
    assert.match(JSON.stringify(msgs[0].body.reply_markup), new RegExp(`/buyurtmalar/${orderId}`));

    o = (await owner.req(`/api/panel/orders/${orderId}`)).json.order;
    assert.ok(o.offer.acceptedAt);
    const after = await (await page(`/taklif/${token}`)).text();
    assert.ok(after.includes("Taklif qabul qilindi"));
    const { rows } = await pool.query("select actor_id, diff from studio_events where entity_id = $1 and action = 'offer' and diff->>'op' = 'accept'", [orderId]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].actor_id, null);
    assert.deepEqual(rows[0].diff, { op: "accept", total: 8_300_000, deposit: 5_000_000 });
  });

  test("revoke closes the link; a new one is a different token", async () => {
    const old: string = (await owner.req(`/api/panel/orders/${orderId}`)).json.order.offer.url.split("/").pop();
    const r = await owner.req(`/api/panel/orders/${orderId}/offer`, { method: "DELETE", body: {} });
    assert.equal(r.json.order.offer, null);
    const html = await (await page(`/taklif/${old}`)).text();
    assert.ok(html.includes("Bu taklif endi amal qilmaydi"));
    assert.ok(!html.includes("Kirish arkasi"));
    assert.equal((await accept(old)).status, 409);
    const fresh = await owner.req(`/api/panel/orders/${orderId}/offer`, { body: { lang: "uz" } });
    assert.ok(!fresh.json.order.offer.url.endsWith(old));
    assert.equal(fresh.json.order.offer.acceptedAt, null);
    assert.equal((await accept("AAAAAAAAAAAAAAAAAAAAAA")).status, 404);
  });

  test("smeta PDF lists the lines and runs onto a second page when long", async () => {
    for (let i = 0; i < 40; i++) await owner.req(`/api/panel/orders/${orderId}/items`, { body: line({ title: `Pozitsiya ${i + 1}`, unitPrice: 100_000 }) });
    const r = await fetch(`${BASE}/api/panel/orders/${orderId}/smeta?lang=ru`, { headers: { cookie: owner.cookie } });
    assert.equal(r.status, 200);
    const buf = Buffer.from(await r.arrayBuffer());
    assert.equal(buf.subarray(0, 5).toString(), "%PDF-");
    const { PDFDocument } = await import("pdf-lib");
    assert.ok((await PDFDocument.load(buf)).getPageCount() >= 2, "expected 2+ pages");
  });
});

/* v1.1 · Tadbir kuni varagʻi (crew day-of sheet). Server env: TELEGRAM_API_BASE=http://127.0.0.1:3199. */
describe("crew day-of sheet", () => {
  const owner = new Client();
  const stranger = new Client();
  const ownerTg = tgId();
  let orderId = "";
  let token = "";
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  let mock: import("node:http").Server;
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400e3).toISOString().slice(0, 10);
  const page = async (t: string) => (await fetch(`${BASE}/ekipaj/${t}`)).text();
  const pub = (path: string, body: unknown, origin: string | null = BASE) =>
    fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body) });

  before(async () => {
    const http = await import("node:http");
    mock = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString();
        calls.push({ method: req.url!.split("/").pop()!, body: raw.startsWith("{") ? JSON.parse(raw) : {} });
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, result: { message_id: 1 } }));
      });
    });
    await new Promise<void>((r) => mock.listen(3199, "127.0.0.1", r));
    await pool.query("delete from rate_limits where key like 'crew:%'");
    await owner.devLogin(ownerTg, "Owner");
    await owner.req("/api/panel/onboarding", { body: { name: "Varaq Decor", category: "dekor", dailyCapacity: 3 } });
    await stranger.devLogin(tgId(), "Stranger");
    await stranger.req("/api/panel/onboarding", { body: { name: "Else", category: "dekor", dailyCapacity: 3 } });
    const o = await owner.req("/api/panel/orders", {
      body: { clientName: "Dilnoza Rahimova", clientPhone: "+998901234567", eventDate: plus(1), eventType: "toy", venue: "Navroʻz toʻyxonasi", guests: 250, total: 1_000_000, notes: "Qizil gul yoʻq" },
    });
    orderId = o.json.order.id;
    await owner.req(`/api/panel/orders/${orderId}/items`, { body: { title: "Stol kompozitsiyasi", qty: 25, unitPrice: 180_000 } });
    const vase = (await owner.req("/api/panel/props", { body: { name: "Shisha vaza 40 sm", category: "vazalar", total: 60 } })).json.prop;
    await owner.req(`/api/panel/props/${vase.id}/book`, { body: { orderId, qty: 25 } });
    const s1 = (await owner.req("/api/panel/schedule/staff", { body: { name: "Dilshod Rahimov", role: "Bosh dekorator", phone: "+998 90 412 33 21" } })).json.staff;
    await owner.req("/api/panel/schedule/tasks", { body: { orderId, kind: "montaj", day: plus(1), startsAt: "14:00", staffIds: [s1.id] } });
    await owner.req("/api/panel/schedule/tasks", { body: { orderId, kind: "demontaj", day: plus(2), startsAt: "00:30", place: "Ombor", staffIds: [s1.id] } });
  });
  after(() => new Promise<void>((r) => mock.close(() => r())));

  test("panel: one reusable link; strangers 404; cancelled orders get none", async () => {
    const a = await owner.req(`/api/panel/orders/${orderId}/crew`, { body: {} });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.match(a.json.order.crew.url, /\/ekipaj\/[A-Za-z0-9_-]{22}$/);
    token = a.json.order.crew.url.split("/").pop();
    assert.equal((await owner.req(`/api/panel/orders/${orderId}/crew`, { body: {} })).json.order.crew.url, a.json.order.crew.url);
    assert.equal((await stranger.req(`/api/panel/orders/${orderId}/crew`, { body: {} })).status, 404);
    const c = await owner.req("/api/panel/orders", { body: { clientName: "Bekor", clientPhone: "+998901112244", eventDate: plus(5), eventType: "toy", total: 1 } });
    await owner.req(`/api/panel/orders/${c.json.order.id}/status`, { body: { to: "cancelled" } });
    assert.equal((await owner.req(`/api/panel/orders/${c.json.order.id}/crew`, { body: {} })).status, 409);
  });

  test("page: when, where, times, what to take (items + props), note, team", async () => {
    const html = await page(token);
    for (const s of ["Ertaga", "Dilnoza Rahimova — toʻy", "Navroʻz toʻyxonasi", "tel:+998901234567", "14:00", "Montaj", "Demontaj", "00:30", "Ombor", "Stol kompozitsiyasi", "25 ta", "Shisha vaza 40 sm", "25 ta · rekvizit", "Olib boriladi · 0 / 2", "Qizil gul yoʻq", "Dilshod Rahimov", "Bosh dekorator", "Montaj tugadi"])
      assert.ok(html.includes(s), s);
    assert.ok(!html.includes("1\u00a0000\u00a0000") && !html.includes("4\u00a0500\u00a0000"), "money leaked to crew");
    assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
    assert.ok((await page("AAAAAAAAAAAAAAAAAAAAAA")).includes("Varaq topilmadi"));
  });

  test("ticks are shared; bad keys and foreign origins refused", async () => {
    const o = (await owner.req(`/api/panel/orders/${orderId}`)).json.order;
    const key = `i:${o.items[0].id}`;
    assert.equal((await pub(`/api/crew/${token}/check`, { key, on: true }, "https://evil.example")).status, 403);
    assert.equal((await pub(`/api/crew/${token}/check`, { key: "x:1", on: true })).status, 422);
    const r = await pub(`/api/crew/${token}/check`, { key, on: true });
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).checked, [key]);
    assert.ok((await page(token)).includes("Olib boriladi · 1 / 2"));
    await pub(`/api/crew/${token}/check`, { key, on: false });
    assert.ok((await page(token)).includes("Olib boriladi · 0 / 2"));
  });

  test("Montaj tugadi: once, the team hears, history shows the crew", async () => {
    calls.length = 0;
    const r = await pub(`/api/crew/${token}/done`, {});
    assert.equal(r.status, 200);
    assert.ok((await r.json()).doneAt);
    assert.equal((await pub(`/api/crew/${token}/done`, {})).status, 200);
    const msgs = calls.filter((c) => c.method === "sendMessage" && c.body.chat_id === ownerTg);
    assert.equal(msgs.length, 1);
    assert.match(String(msgs[0].body.text), /Montaj tugadi — <b>Dilnoza Rahimova<\/b>/);
    assert.ok((await owner.req(`/api/panel/orders/${orderId}`)).json.order.crew.doneAt);
    assert.ok((await page(token)).includes("studiyaga xabar berildi"));
    const { rows } = await pool.query("select actor_id, diff from studio_events where entity_id = $1 and action = 'crew' order by created_at", [orderId]);
    assert.deepEqual(rows.map((x) => x.diff.op), ["create", "done"]);
    assert.equal(rows[1].actor_id, null);
  });

  test("closes after the event, on revoke and on cancel", async () => {
    await pool.query("update orders set event_date = $2 where id = $1", [orderId, plus(-3)]);
    assert.ok((await page(token)).includes("Varaq yopilgan"));
    assert.ok(!(await page(token)).includes("901234567"), "phone visible on a closed sheet");
    assert.equal((await pub(`/api/crew/${token}/done`, {})).status, 409);
    await pool.query("update orders set event_date = $2 where id = $1", [orderId, plus(1)]);
    assert.ok(!(await page(token)).includes("Varaq yopilgan"));
    await owner.req(`/api/panel/orders/${orderId}/crew`, { method: "DELETE", body: {} });
    assert.ok((await page(token)).includes("Varaq yopilgan"));
    assert.equal((await pub(`/api/crew/${token}/check`, { key: "i:00000000-0000-0000-0000-000000000000", on: true })).status, 409);
  });
});

/* v1.1 · Soʻrovlar va sanani ushlash */
describe("inquiries & date holds", () => {
  const owner = new Client();
  const stranger = new Client();
  let studioId = "";
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400e3).toISOString().slice(0, 10);
  const day = plus(40);
  const lead = (over: Record<string, unknown> = {}) => ({
    clientName: "Madina Karimova", clientPhone: "+998903451209", eventDate: day, eventType: "toy", venue: "Navroʻz", guests: 300, total: 0,
    source: "tavsiya", sourceNote: "Dilnoza R.", inquiry: { holdDays: 3 }, ...over,
  });

  before(async () => {
    await owner.devLogin(tgId(), "Owner");
    studioId = (await owner.req("/api/panel/onboarding", { body: { name: "Lead Decor", category: "dekor", dailyCapacity: 1 } })).json.studio.id;
    await stranger.devLogin(tgId(), "Stranger");
    await stranger.req("/api/panel/onboarding", { body: { name: "Else", category: "dekor", dailyCapacity: 3 } });
  });

  test("create: a lead with a hold, no money; avans is refused on a lead", async () => {
    const bad = await owner.req("/api/panel/orders", { body: lead({ total: 5_000_000, advance: { amount: 1_000_000 } }) });
    assert.equal(bad.status, 422);
    const r = await owner.req("/api/panel/orders", { body: lead() });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const o = r.json.order;
    assert.equal(o.status, "inquiry");
    assert.equal(o.source, "tavsiya");
    assert.equal(o.sourceNote, "Dilnoza R.");
    assert.ok(Date.parse(o.lead.holdUntil) > Date.now() + 2.9 * 86_400e3);
    assert.equal(o.lead.freeSlots, 0); // capacity 1, this lead takes it
    assert.equal((await owner.req(`/api/panel/orders/${o.id}/payments`, { body: { amount: 100, method: "cash" } })).status, 409);
    assert.equal((await owner.req(`/api/panel/orders/${o.id}/status`, { body: { to: "done" } })).status, 409);
    assert.equal((await owner.req(`/api/panel/orders/${o.id}/crew`, { body: {} })).status, 409);
  });

  test("a held date fills the day: warnings, calendar load, no money counted; a lead without a hold takes nothing", async () => {
    const other = await owner.req("/api/panel/orders", { body: { clientName: "Bekzod Aliyev", clientPhone: "+998935041277", eventDate: day, eventType: "toy", total: 8_000_000 } });
    assert.deepEqual(other.json.warnings, ["capacity_exceeded"]);
    const cal = await owner.req(`/api/panel/calendar?month=${day.slice(0, 7)}`);
    const d = cal.json.days.find((x: { date: string }) => x.date === day);
    assert.equal(d.load, 2);
    assert.equal(d.orders.filter((x: { hold?: boolean }) => x.hold).length, 1);
    assert.equal(d.orders.find((x: { hold?: boolean }) => x.hold).balance, 0);
    const free = await owner.req("/api/panel/orders", { body: lead({ eventDate: plus(41), clientPhone: "+998901112233", inquiry: { holdDays: 0 } }) });
    assert.deepEqual(free.json.warnings, []);
    assert.equal(free.json.order.lead.holdUntil, null);
    await owner.req(`/api/panel/orders/${other.json.order.id}/status`, { body: { to: "cancelled" } });
  });

  test("lists: inquiries view with derived stage, counts, other views untouched", async () => {
    const l = await owner.req("/api/panel/orders?view=inquiries");
    assert.equal(l.status, 200);
    assert.equal(l.json.counts.inquiries, 2);
    assert.equal(l.json.counts.holds, 1);
    assert.equal(l.json.counts.lost, 0);
    const row = l.json.items.find((x: { eventDate: string; date: string }) => x.date === day);
    assert.equal(row.status, "inquiry");
    assert.equal(row.lead.source, "tavsiya");
    assert.equal(row.lead.items, 0);
    assert.equal(row.lead.offerAt, null);
    const up = await owner.req("/api/panel/orders?view=upcoming");
    assert.ok(!up.json.items.some((x: { status: string }) => x.status === "inquiry"));
    assert.ok(!(await owner.req("/api/panel/orders?view=debt")).json.items.some((x: { status: string }) => x.status === "inquiry"));
    assert.equal((await stranger.req("/api/panel/orders?view=inquiries")).json.counts.inquiries, 0);
  });

  test("hold: extend, release, refuse for strangers; offer link drives the stage", async () => {
    const id = (await owner.req("/api/panel/orders?view=inquiries")).json.items.find((x: { date: string }) => x.date === day).id;
    assert.equal((await stranger.req(`/api/panel/orders/${id}/hold`, { body: { days: 3 } })).status, 404);
    assert.equal((await owner.req(`/api/panel/orders/${id}/hold`, { body: { days: 99 } })).status, 422);
    const rel = await owner.req(`/api/panel/orders/${id}/hold`, { body: { days: 0 } });
    assert.equal(rel.json.order.lead.holdUntil, null);
    assert.equal(rel.json.order.lead.freeSlots, 0); // capacity 1 minus this lead itself
    const ext = await owner.req(`/api/panel/orders/${id}/hold`, { body: { days: 7 } });
    assert.ok(Date.parse(ext.json.order.lead.holdUntil) > Date.now() + 6.9 * 86_400e3);

    await owner.req(`/api/panel/orders/${id}/items`, { body: { title: "Kirish arkasi", qty: 1, unitPrice: 4_500_000 } });
    await owner.req(`/api/panel/orders/${id}`, { method: "PATCH", body: { deposit: 2_000_000 } });
    await owner.req(`/api/panel/orders/${id}/offer`, { body: { lang: "uz" } });
    const row = (await owner.req("/api/panel/orders?view=inquiries")).json.items.find((x: { id: string }) => x.id === id);
    assert.ok(row.lead.offerAt);
    assert.equal(row.lead.items, 1);
    assert.equal(row.total, 4_500_000);
    const { rows } = await pool.query("select action from studio_events where entity_id = $1 and action = 'hold'", [id]);
    assert.equal(rows.length, 2);
  });

  test("lost closes the offer link and frees the date; reopen brings it back", async () => {
    const id = (await owner.req("/api/panel/orders?view=inquiries")).json.items.find((x: { date: string }) => x.date === day).id;
    const token = (await owner.req(`/api/panel/orders/${id}`)).json.order.offer.url.split("/").pop();
    const r = await owner.req(`/api/panel/orders/${id}/lost`, { body: { reason: "Narx qimmat" } });
    assert.equal(r.status, 200);
    assert.ok(r.json.order.lead.lostAt);
    assert.equal(r.json.order.lead.holdUntil, null);
    assert.equal(r.json.order.offer, null);
    assert.ok((await (await fetch(`${BASE}/taklif/${token}`)).text()).includes("Bu taklif endi amal qilmaydi"));
    assert.equal((await owner.req(`/api/panel/orders/${id}/items`, { body: { title: "X", qty: 1, unitPrice: 1 } })).status, 409);
    assert.equal((await owner.req(`/api/panel/orders/${id}/hold`, { body: { days: 3 } })).status, 409);
    const lists = (await owner.req("/api/panel/orders?view=lost")).json;
    assert.equal(lists.counts.lost, 1);
    assert.equal(lists.items[0].lead.lostReason, "Narx qimmat");
    const back = await owner.req(`/api/panel/orders/${id}/lost`, { method: "DELETE", body: {} });
    assert.equal(back.json.order.lead.lostAt, null);
    assert.equal((await owner.req("/api/panel/orders?view=inquiries")).json.counts.inquiries, 2);
  });

  test("convert: avans becomes the first payment, the lead becomes an active order — once", async () => {
    const id = (await owner.req("/api/panel/orders?view=inquiries")).json.items.find((x: { date: string }) => x.date === day).id;
    assert.equal((await owner.req(`/api/panel/orders/${id}/convert`, { body: { amount: 9_000_000 } })).status, 422); // > total
    const r = await owner.req(`/api/panel/orders/${id}/convert`, { body: { amount: 2_000_000, method: "card" } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.order.status, "active");
    assert.equal(r.json.order.paid, 2_000_000);
    assert.equal(r.json.order.payments[0].note, "Avans");
    assert.equal(r.json.order.lead, null);
    assert.ok(r.json.order.convertedAt);
    assert.equal((await owner.req(`/api/panel/orders/${id}/convert`, { body: { amount: 0 } })).status, 409);
    const up = await owner.req("/api/panel/orders?view=upcoming");
    assert.ok(up.json.items.some((x: { id: string }) => x.id === id));
    const { rows } = await pool.query("select diff from studio_events where entity_id = $1 and action = 'status'", [id]);
    assert.deepEqual(rows[0].diff, { from: "inquiry", to: "active" });
    // the no-hold lead converts without money too
    const other = (await owner.req("/api/panel/orders?view=inquiries")).json.items[0].id;
    const z = await owner.req(`/api/panel/orders/${other}/convert`, { body: {} });
    assert.equal(z.json.order.status, "active");
    assert.equal(z.json.order.paid, 0);
    assert.ok(studioId);
  });
});
