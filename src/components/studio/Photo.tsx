"use client";

import { useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { Button } from "./Button";
import { StudioIcon } from "./icons";
import { ACCEPT, uploadImage, type FileKind } from "./upload";

export type Photo = { id: string; url: string } | null;

/* Figma «Chek rasmini qoʻshish» (499:11777): dashed tile with a camera → after upload, a thumbnail
   row with Almashtirish / Olib tashlash. The file is uploaded at once (resized in the browser);
   the form saves only its id, and an unsaved upload is purged by the daily cron. */
export function PhotoField({
  kind,
  value,
  onChange,
  title,
  done,
  onBusy,
}: {
  kind: FileKind;
  value: Photo;
  onChange(p: Photo): void;
  title: string; // "Chek rasmini qoʻshish"
  done: string; // "Chek qoʻshildi"
  onBusy?(busy: boolean): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    onBusy?.(true);
    setError(null);
    try {
      const up = await uploadImage(file, kind);
      onChange({ id: up.id, url: up.url });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Rasm yuklanmadi");
    } finally {
      setBusy(false);
      onBusy?.(false);
      if (input.current) input.current.value = "";
    }
  }
  const file = <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => pick(e.target.files?.[0])} aria-label={title} />;
  return (
    <div className="ds-field">
      {value ? (
        <div className="ds-photo-row">
          <a href={value.url} target="_blank" rel="noreferrer" className="ds-photo-thumb" aria-label="Rasmni ochish">
            {/* eslint-disable-next-line @next/next/no-img-element -- private, session-gated image */}
            <img src={value.url} alt="" width={48} height={48} />
          </a>
          <span className="ds-photo-text">
            <span className="ds-body-strong">{done}</span>
            <span className="ds-body-sm ds-secondary">{busy ? "Yuklanmoqda…" : "Koʻrish uchun bosing"}</span>
          </span>
          <Button variant="ghost" onClick={() => input.current?.click()} loading={busy}>
            Almashtirish
          </Button>
          <button type="button" className="ds-iconbtn" data-style="ghost" onClick={() => onChange(null)} disabled={busy} aria-label="Rasmni olib tashlash">
            <StudioIcon name="cross" size={20} />
          </button>
          {file}
        </div>
      ) : (
        <button type="button" className="ds-photo-add" onClick={() => input.current?.click()} disabled={busy} aria-busy={busy}>
          <StudioIcon name="camera" variant="Line" size={20} />
          <span className="ds-photo-text">
            <span className="ds-body-strong">{busy ? "Yuklanmoqda…" : title}</span>
            <span className="ds-body-sm ds-secondary">Ixtiyoriy · JPG yoki PNG</span>
          </span>
        </button>
      )}
      {!value && file}
      {error && (
        <p className="ds-helper" data-error role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/* Panel block (Figma 499:12089 «CHEK»): the picture on a muted tile, opens full size */
export function PhotoView({ label, photo, alt }: { label: string; photo: Photo; alt: string }) {
  if (!photo) return null;
  return (
    <section className="ds-photo-view" aria-label={label}>
      <h3 className="ds-caps">{label}</h3>
      <a href={photo.url} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element -- private, session-gated image */}
        <img src={photo.url} alt={alt} loading="lazy" />
      </a>
    </section>
  );
}

/* Figma Rekvizit · qoʻshish (495:9677): 80×80 square beside the name — dashed «Rasm» → the photo */
export function PhotoTile({ kind, value, onChange, onBusy }: { kind: FileKind; value: Photo; onChange(p: Photo): void; onBusy?(busy: boolean): void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    onBusy?.(true);
    setError(null);
    try {
      const up = await uploadImage(file, kind);
      onChange({ id: up.id, url: up.url });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Rasm yuklanmadi");
    } finally {
      setBusy(false);
      onBusy?.(false);
      if (input.current) input.current.value = "";
    }
  }
  return (
    <div className="ds-photo-tilewrap">
      <button type="button" className="ds-photo-tile" data-filled={value ? "" : undefined} onClick={() => input.current?.click()} disabled={busy} aria-busy={busy} aria-label={value ? "Rasmni almashtirish" : "Rasm qoʻshish"}>
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, session-gated image
          <img src={value.url} alt="" />
        ) : (
          <>
            <StudioIcon name="camera" variant="Line" size={20} />
            <span className="ds-label">{busy ? "…" : "Rasm"}</span>
          </>
        )}
      </button>
      {value && (
        <button type="button" className="ds-photo-x" onClick={() => onChange(null)} aria-label="Rasmni olib tashlash">
          <StudioIcon name="cross" size={14} />
        </button>
      )}
      <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => pick(e.target.files?.[0])} aria-label="Rasm fayli" />
      {error && (
        <p className="ds-helper" data-error role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
