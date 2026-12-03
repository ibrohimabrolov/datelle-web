import type { NextRequest } from "next/server";
import { HttpError, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { FILE_KINDS, MAX_FILE_BYTES, saveFile, type FileKind } from "@/server/panel/files";

/* Raw image body (not JSON). CSRF: an image/* content type is not CORS-safelisted, so a cross-site
   page can't send it without a preflight we never answer; the Origin check covers the rest. */
export const POST = route(async (req: NextRequest) => {
  const ct = req.headers.get("content-type") ?? "";
  if (!/^image\/(png|jpeg|webp)$/.test(ct)) throw new HttpError(415, "unsupported_media_type", "Faqat PNG, JPG yoki WebP rasm");
  const origin = URL.parse(req.headers.get("origin") ?? "");
  if (!origin || origin.host !== req.headers.get("host")) throw new HttpError(403, "bad_origin", "Ruxsat yoʻq");
  const kind = req.nextUrl.searchParams.get("kind") as FileKind;
  if (!FILE_KINDS.includes(kind)) throw new HttpError(422, "bad_kind", "Notoʻgʻri turdagi fayl");
  if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE_BYTES) throw new HttpError(413, "too_large", "Rasm 2 MB dan katta");
  const ctx = await requireStudio(req);
  const data = Buffer.from(await req.arrayBuffer());
  return json(await saveFile(ctx, kind, data), { status: 201 });
});
