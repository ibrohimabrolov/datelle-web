/* Integration tests against a running server: BASE=http://localhost:3100
   Site-level API: health, security headers, removed marketplace endpoints, admin sign-in.
   Everything studio-side lives in tests/panel.test.ts. */
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";

const BASE = process.env.BASE ?? "http://localhost:3100";

class Client {
  cookie = "";
  async req(path: string, opts: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.body !== undefined) {
      headers["content-type"] ??= "application/json";
      headers.origin ??= BASE;
    }
    if (this.cookie) headers.cookie = this.cookie;
    const res = await fetch(BASE + path, { method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"), headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), redirect: "manual" });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    const json = await res.json().catch(() => null);
    return { status: res.status, json, headers: res.headers };
  }
}

before(async () => {
  // fresh rate-limit windows so repeated local runs don't trip the per-IP limits
  if (process.env.DATABASE_URL) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query("delete from rate_limits");
    await pool.end();
  }
});

describe("site", () => {
  test("health", async () => {
    const r = await new Client().req("/api/health");
    assert.equal(r.status, 200);
    assert.equal(r.json.db, "up");
  });

  test("security headers: pages not frameable, panel frameable by Telegram only", async () => {
    const home = await fetch(`${BASE}/`);
    assert.equal(home.headers.get("x-content-type-options"), "nosniff");
    assert.equal(home.headers.get("content-security-policy"), "frame-ancestors 'self'");
    assert.equal(home.headers.get("x-powered-by"), null);
    const panel = await fetch(`${BASE}/panel`, { redirect: "manual" });
    assert.match(panel.headers.get("content-security-policy") ?? "", /frame-ancestors 'self' https:\/\/web\.telegram\.org/);
  });

  test("removed marketplace: APIs are gone, old pages redirect home", async () => {
    const c = new Client();
    for (const p of ["/api/auth/otp", "/api/leads", "/api/partners", "/api/requests"]) {
      assert.equal((await c.req(p, { body: {} })).status, 404, p);
    }
    for (const p of ["/api/me", "/api/vendors/search", "/api/availability"]) {
      assert.equal((await c.req(p)).status, 404, p);
    }
    for (const p of ["/studiyalar", "/kirish", "/studio/gulnoza-decor"]) {
      const r = await fetch(BASE + p, { redirect: "manual" });
      assert.equal(r.status, 307, p);
      assert.equal(new URL(r.headers.get("location") ?? "", BASE).pathname, "/", p);
    }
  });

  test("server HTML carries the page language (two root layouts)", async () => {
    const lang = async (p: string) => (await (await fetch(BASE + p)).text()).match(/<html[^>]*lang="([^"]+)"/)?.[1];
    assert.equal(await lang("/"), "uz");
    assert.equal(await lang("/ru"), "ru");
    assert.equal(await lang("/maxfiylik"), "uz");
  });

  test("privacy page and 404", async () => {
    assert.equal((await fetch(`${BASE}/maxfiylik`)).status, 200);
    assert.equal((await fetch(`${BASE}/yoq-sahifa`)).status, 404);
  });

  test("telegram status needs the cron secret", async () => {
    assert.equal((await new Client().req("/api/telegram/status")).status, 401);
  });
});

describe("admin", () => {
  const admin = new Client();
  const pw = process.env.ADMIN_PASSWORD ?? "";

  test("/admin opens the subscription page", async () => {
    const r = await fetch(`${BASE}/admin`, { redirect: "manual" });
    assert.equal(r.status, 307);
    assert.equal(new URL(r.headers.get("location") ?? "", BASE).pathname, "/admin/floreal");
  });

  test("closed without the cookie; wrong password 401; forged cookie 401; foreign origin 403", async () => {
    assert.ok(pw, "ADMIN_PASSWORD must be set for admin tests");
    assert.equal((await new Client().req("/api/admin/me")).status, 401);
    assert.equal((await new Client().req("/api/admin/login", { body: { password: "wrong" } })).status, 401);
    const forged = new Client();
    forged.cookie = `dt_admin=${Date.now() + 86_400_000}.${"a".repeat(64)}`;
    assert.equal((await forged.req("/api/admin/me")).status, 401);
    assert.equal((await new Client().req("/api/admin/login", { body: { password: pw }, headers: { origin: "https://evil.example" } })).status, 403);
  });

  test("login → me", async () => {
    const r = await admin.req("/api/admin/login", { body: { password: pw } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("set-cookie") ?? "", /HttpOnly/i);
    const me = await admin.req("/api/admin/me");
    assert.equal(me.status, 200);
    assert.equal(me.headers.get("cache-control"), "no-store");
  });

  test("logout", async () => {
    await admin.req("/api/admin/logout", { body: {} });
    assert.equal((await admin.req("/api/admin/me")).status, 401);
  });
});
