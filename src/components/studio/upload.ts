"use client";

import { ApiError, apiDefaults } from "@/lib/api";

/* Resize in the browser, then upload raw bytes (POST /api/panel/files). A 4 MB phone photo of a
   receipt becomes ~150 KB; a logo becomes a 512px PNG (keeps transparency, and the Smeta PDF can
   embed PNG/JPEG but not WebP). EXIF orientation is applied, so portrait photos stay upright. */
export type FileKind = "logo" | "receipt" | "prop";
export type Uploaded = { id: string; url: string; width: number | null; height: number | null };

const SPEC: Record<FileKind, { max: number; type: "image/png" | "image/jpeg"; quality?: number }> = {
  logo: { max: 512, type: "image/png" },
  receipt: { max: 1600, type: "image/jpeg", quality: 0.82 },
  prop: { max: 1200, type: "image/jpeg", quality: 0.82 },
};

export const ACCEPT = "image/png,image/jpeg,image/webp,image/heic,image/heif";

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // Older Safari: fall back to <img>, which also honours EXIF orientation
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } catch {
      throw new ApiError(415, "bad_type", "Bu rasmni ochib boʻlmadi — JPG yoki PNG tanlang");
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export async function resizeImage(file: File, kind: FileKind): Promise<Blob> {
  if (!file.type.startsWith("image/") && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) throw new ApiError(415, "bad_type", "Faqat rasm yuklash mumkin");
  if (file.size > 25 * 1024 * 1024) throw new ApiError(413, "too_large", "Rasm 25 MB dan katta");
  const src = await decode(file);
  const w0 = "naturalWidth" in src ? src.naturalWidth : src.width;
  const h0 = "naturalHeight" in src ? src.naturalHeight : src.height;
  const { max, type, quality } = SPEC[kind];
  const k = Math.min(1, max / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k));
  const h = Math.max(1, Math.round(h0 * k));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d")!;
  if (type === "image/jpeg") {
    g.fillStyle = "#fff"; // transparent PNG → JPEG would turn black
    g.fillRect(0, 0, w, h);
  }
  g.imageSmoothingQuality = "high";
  g.drawImage(src, 0, 0, w, h);
  if ("close" in src) src.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, quality));
  if (!blob) throw new ApiError(0, "encode", "Rasmni tayyorlab boʻlmadi");
  return blob;
}

export async function uploadImage(file: File, kind: FileKind): Promise<Uploaded> {
  const blob = await resizeImage(file, kind);
  let res: Response;
  try {
    res = await fetch(`/api/panel/files?kind=${kind}`, {
      method: "POST",
      headers: { ...apiDefaults, "content-type": blob.type },
      body: blob,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "network", "Internet aloqasini tekshiring");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } }).error ?? {};
    throw new ApiError(res.status, err.code ?? "unknown", err.message ?? "Rasm yuklanmadi");
  }
  return data as Uploaded;
}
