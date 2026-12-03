"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { Button } from "./Button";
import type { OrderFull } from "./data";
import { StudioIcon } from "./icons";
import { Modal } from "./Modal";

/* Ekipaj varagʻi (Figma v1.1 · 13): the order's day-of page for hired crew. Opening this makes the link
   (once); the bot also attaches it to every task of the order. Revoking stops it opening. */
export function CrewDialog({ order, onOrder, onClose, toast }: { order: OrderFull; onOrder(o: OrderFull): void; onClose(): void; toast(text: string): void }) {
  const [crew, setCrew] = useState(order.crew);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (order.crew) return;
    let alive = true;
    api<{ order: OrderFull }>(`/api/panel/orders/${order.id}/crew`, { body: {} })
      .then((r) => {
        if (!alive) return;
        setCrew(r.order.crew);
        onOrder(r.order);
      })
      .catch((e) => alive && setErr(e instanceof ApiError ? e.message : "Havolani yaratib boʻlmadi"));
    return () => {
      alive = false;
    };
  }, [order.crew, order.id, onOrder]);

  const done = crew?.doneAt ? new Date(new Date(crew.doneAt).getTime() + 5 * 3_600_000).toISOString().slice(11, 16) : null;
  return (
    <Modal title="Ekipaj varagʻi" onClose={onClose}>
      <div className="ds-form" style={{ gap: "var(--ds-space-16)" }}>
        <p className="ds-body ds-secondary">
          Tadbir kuni ekipaj uchun bitta sahifa: manzil, vaqtlar, olib boriladigan narsalar, jamoa va izoh. Botga ulangan xodimlarga vazifa bilan birga oʻzi boradi.
        </p>
        {err ? (
          <p className="ds-alert" role="alert">
            {err}
          </p>
        ) : !crew ? (
          <span className="ds-skeleton" style={{ height: 64, borderRadius: "var(--ds-radius-lg)" }} />
        ) : (
          <a className="ds-doc-preview" href={crew.url} target="_blank" rel="noreferrer">
            <StudioIcon name="clipboard-text" size={24} />
            <span>
              <b>{order.client} — varaq</b>
              <span className="ds-label ds-secondary">{done ? `Montaj tugadi · ${done}` : "Ochish · telefon uchun"}</span>
            </span>
            <StudioIcon name="chevron-right" />
          </a>
        )}
        <div className="ds-modal-foot">
          {crew && !confirm && (
            <Button variant="ghost" className="ds-foot-start" style={{ color: "var(--ds-text-danger)" }} onClick={() => setConfirm(true)}>
              Havolani oʻchirish
            </Button>
          )}
          {confirm && (
            <Button
              variant="destructive"
              className="ds-foot-start"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await api<{ order: OrderFull }>(`/api/panel/orders/${order.id}/crew`, { method: "DELETE", body: {} });
                  onOrder(r.order);
                  toast("Havola oʻchirildi — eski varaq endi ochilmaydi");
                  onClose();
                } catch (e) {
                  setErr(e instanceof ApiError ? e.message : "Oʻchirib boʻlmadi");
                  setBusy(false);
                }
              }}
            >
              Ha, oʻchirish
            </Button>
          )}
          <Button
            icon={<StudioIcon name="copy" variant="Filled" />}
            disabled={!crew}
            data-autofocus
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(crew!.url);
                toast("Havola nusxalandi — ekipaj chatiga yuboring");
              } catch {
                toast(crew!.url);
              }
              onClose();
            }}
          >
            Havolani nusxalash
          </Button>
        </div>
      </div>
    </Modal>
  );
}
