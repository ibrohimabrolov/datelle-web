import "server-only";
import { lt, sql } from "drizzle-orm";
import { db, schema } from "./db";

/* Daily cleanup of rows that only grow: rate-limit windows (longest window is 1 day),
   OTP codes (live minutes) and expired sessions. Run from the daily cron. */
export async function purgeStaleRows() {
  const [rateLimits, otpCodes, sessions] = await Promise.all([
    db.delete(schema.rateLimits).where(lt(schema.rateLimits.windowStart, sql`now() - interval '2 days'`)),
    db.delete(schema.otpCodes).where(lt(schema.otpCodes.createdAt, sql`now() - interval '1 day'`)),
    db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, sql`now()`)),
  ]);
  return { rateLimits: rateLimits.rowCount ?? 0, otpCodes: otpCodes.rowCount ?? 0, sessions: sessions.rowCount ?? 0 };
}
