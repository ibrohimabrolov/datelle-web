import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { HttpError } from "../http";
import { limit } from "../ratelimit";
import { audit, memberships, requirePanelUser, type StudioCtx } from "./auth";

/* Studio images — see schema.files. The browser resizes before upload; the server trusts nothing:
   type is taken from magic bytes (SVG and anything else is refused), size is capped, and a file is
   only ever served to members of its studio. */

export type FileKind = "logo" | "receipt" | "prop";
export const FILE_KINDS: FileKind[] = ["logo", "receipt", "prop"];
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const STUDIO_QUOTA_BYTES = 200 * 1024 * 1024; // ~1 000 receipts — a guard, not a plan limit

type Sniffed = { mime: "image/png" | "image/jpeg" | "image/webp"; width: number | null; height: number | null };

export function sniffImage(b: Buffer): Sniffed | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) {
    return { mime: "image/png", width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    // walk markers to the first SOFn frame header
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: "image/jpeg", height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        i += 2;
        continue;
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
    return { mime: "image/jpeg", width: null, height: null };
  }
  if (b.length > 16 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return { mime: "image/webp", width: null, height: null };
  return null;
}

export async function saveFile(ctx: StudioCtx, kind: FileKind, data: Buffer) {
  if (kind === "logo" && ctx.role !== "owner") throw new HttpError(403, "forbidden", "Logoni faqat studiya egasi oʻzgartiradi");
  if (!data.length) throw new HttpError(422, "empty", "Fayl boʻsh");
  if (data.length > MAX_FILE_BYTES) throw new HttpError(413, "too_large", "Rasm 2 MB dan katta");
  const img = sniffImage(data);
  if (!img) throw new HttpError(415, "bad_type", "Faqat PNG, JPG yoki WebP rasm");
  if (img.width !== null && img.height !== null && (img.width < 16 || img.height < 16 || img.width > 8000 || img.height > 8000))
    throw new HttpError(422, "bad_size", "Rasm oʻlchami notoʻgʻri");
  await limit(`files:${ctx.studio.id}`, 120, 3600, "Juda koʻp yuklash. Birozdan keyin urinib koʻring.");
  const [{ used }] = await db.select({ used: sql<number>`coalesce(sum(${schema.files.size}), 0)::int` }).from(schema.files).where(eq(schema.files.studioId, ctx.studio.id));
  if (used + data.length > STUDIO_QUOTA_BYTES) throw new HttpError(507, "quota", "Rasmlar uchun joy tugadi — bizga yozing");
  const [row] = await db
    .insert(schema.files)
    .values({ studioId: ctx.studio.id, kind, mime: img.mime, size: data.length, width: img.width, height: img.height, data, createdBy: ctx.user.id })
    .returning({ id: schema.files.id });
  return { id: row.id, url: fileUrl(row.id), width: img.width, height: img.height };
}

export const fileUrl = (id: string | null | undefined) => (id ? `/api/panel/files/${id}` : null);

/* Served to any member of the file's studio — an <img> can't send the x-studio-id header,
   so membership is checked against the file's own studio rather than the active one. */
export async function readFile(id: string) {
  const user = await requirePanelUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "not_found", "Fayl topilmadi");
  const [f] = await db.select({ studioId: schema.files.studioId, mime: schema.files.mime, data: schema.files.data }).from(schema.files).where(eq(schema.files.id, id));
  if (!f || !(await memberships(user.id)).some((s) => s.id === f.studioId)) throw new HttpError(404, "not_found", "Fayl topilmadi");
  return f;
}

/* For attaching: the file must belong to this studio and be of the expected kind */
export async function assertFile(studioId: string, id: string | null | undefined, kind: FileKind) {
  if (!id) return null;
  const [f] = await db.select({ id: schema.files.id }).from(schema.files).where(and(eq(schema.files.id, id), eq(schema.files.studioId, studioId), eq(schema.files.kind, kind)));
  if (!f) throw new HttpError(422, "bad_file", "Rasm topilmadi — qayta yuklang", { fields: { file: "Qayta yuklang" } });
  return f.id;
}

export async function setStudioLogo(ctx: StudioCtx, fileId: string | null) {
  if (ctx.role !== "owner") throw new HttpError(403, "forbidden", "Logoni faqat studiya egasi oʻzgartiradi");
  const id = await assertFile(ctx.studio.id, fileId, "logo");
  const [before] = await db.select({ logo: schema.studios.logoFileId }).from(schema.studios).where(eq(schema.studios.id, ctx.studio.id));
  await db.transaction(async (tx) => {
    await tx.update(schema.studios).set({ logoFileId: id, updatedAt: new Date() }).where(eq(schema.studios.id, ctx.studio.id));
    await audit(tx, { studioId: ctx.studio.id, actorId: ctx.user.id, entity: "studio", entityId: ctx.studio.id, action: "update", diff: { logo: [before?.logo ?? null, id] } });
  });
  return { logo: fileUrl(id) };
}

/* Daily cron: drop files nothing points at any more (replaced logo, a form closed without saving).
   Soft-deleted expenses/props still reference theirs, so undo keeps the picture. */
export async function purgeOrphanFiles() {
  const { rowCount } = await db.execute(sql`
    delete from files f
    where f.created_at < now() - interval '1 day'
      and not exists (select 1 from studios s where s.logo_file_id = f.id)
      and not exists (select 1 from expenses e where e.receipt_file_id = f.id)
      and not exists (select 1 from props p where p.photo_file_id = f.id)
  `);
  return rowCount ?? 0;
}
