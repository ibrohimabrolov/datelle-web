import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { HttpError } from "./http";
import { limit } from "./ratelimit";

/* ───────────────────────────────────────────────
   Admin — one shared password (ADMIN_PASSWORD), stateless signed cookie.
   Changing the password logs every admin session out.
   ─────────────────────────────────────────────── */
export const ADMIN_COOKIE = "dt_admin";
const ADMIN_DAYS = 7;

const password = () => process.env.ADMIN_PASSWORD?.trim() || null;
const secret = (pw: string) => createHash("sha256").update(`floreal-admin:${pw}:${process.env.OTP_PEPPER ?? ""}`).digest();
const sign = (pw: string, exp: number) => createHmac("sha256", secret(pw)).update(`admin:${exp}`).digest("hex");
const same = (a: string, b: string) => {
  const x = createHash("sha256").update(a).digest();
  const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
};

function assertEnabled() {
  const pw = password();
  if (!pw) throw new HttpError(404, "admin_disabled", "Admin panel yoqilmagan");
  return pw;
}

export async function adminLogin(input: string, ip: string) {
  const pw = assertEnabled();
  await limit(`admin:ip:${ip}`, 5, 900, "Juda koʻp urinish. 15 daqiqadan keyin qayta urinib koʻring.");
  if (!same(input, pw)) throw new HttpError(401, "bad_password", "Parol notoʻgʻri");
  const exp = Date.now() + ADMIN_DAYS * 86_400_000;
  (await cookies()).set(ADMIN_COOKIE, `${exp}.${sign(pw, exp)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(exp),
  });
}

export async function adminLogout() {
  (await cookies()).delete(ADMIN_COOKIE);
}

export async function requireAdmin() {
  const pw = assertEnabled();
  const raw = (await cookies()).get(ADMIN_COOKIE)?.value ?? "";
  const [expS, mac] = raw.split(".");
  const exp = Number(expS);
  if (!mac || !Number.isFinite(exp) || exp < Date.now() || !same(mac, sign(pw, exp)))
    throw new HttpError(401, "admin_unauthorized", "Kirish talab qilinadi");
}
