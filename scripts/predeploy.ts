/* Runs before `next build` on Vercel (package.json → vercel-build): applies pending migrations
   from ./drizzle. Without DATABASE_URL it does nothing, so the site still builds. */
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

async function main() {
  // Neon gives a pooled URL (runtime) and a direct one (migrations); prefer direct
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) {
    console.warn("[predeploy] DATABASE_URL yoʻq — migratsiya oʻtkazib yuborildi");
    return;
  }
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    console.log("[predeploy] migratsiyalar qoʻllandi");
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error("[predeploy] xato:", e);
  process.exit(1);
});
