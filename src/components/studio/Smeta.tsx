"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { dayShort } from "@/lib/dates";
import { groupThousands } from "@/lib/studio/orders";
import { itemsTotal, lineTotal, offerMessage } from "@/lib/studio/offer";
import { Button } from "./Button";
import { agoLabel, SmetaDialog } from "./ClientDocs";
import { dataChanged, type OrderFull, type OrderItem } from "./data";
import { Field, MoneyInput } from "./Fields";
import { StudioIcon } from "./icons";
import { ConfirmDialog, Menu, Modal } from "./Modal";
import { OrderHead } from "./OrderHead";
import { Overlay } from "./Overlay";
import { useStudio } from "./PanelProvider";
import type { ToastMsg } from "./Toast";

/* Figma v1.1 · A1 "Buyurtma · Smeta" — a layer inside the order (like Tarix).
   Pozitsiyalar → Jami + avans → Taklif (the client's link: status, PDF, copy) → sticky "Mijozga Telegram’da yuborish".
   Every change returns the fresh order, so the total and the order layer below stay in step. */

type Saved = { order: OrderFull; warnings?: string[] };
const at = (iso: string) => dayShort(new Date(new Date(iso).getTime() + 5 * 3_600_000).toISOString().slice(0, 10)); // Tashkent day

export function offerStatus(o: OrderFull["offer"]): { title: string; line: string } {
  if (!o) return { title: "Hali yuborilmagan", line: "Mijoz havolada nima kirishi va narxini koʻradi va bir tegishda qabul qiladi." };
  if (o.acceptedAt) return { title: "Qabul qilindi", line: `Mijoz ${o.firstViewedAt ? `${at(o.firstViewedAt)} koʻrdi, ` : ""}${at(o.acceptedAt)} qabul qildi` };
  if (o.lastViewedAt) return { title: "Koʻrildi", line: `Oxirgi marta ${agoLabel(o.lastViewedAt)} · ${o.views} marta ochilgan` };
  return { title: "Yuborishga tayyor", line: `Havola ${at(o.createdAt)} yaratildi · hali koʻrilmagan` };
}

export function SmetaLayer({ order, onOrder, onBack, onClose, toast }: { order: OrderFull; onOrder(o: OrderFull): void; onBack(): void; onClose(): void; toast(t: ToastMsg): void }) {
  const ctx = useStudio();
  const [layer, setLayer] = useState<null | "add" | "deposit" | "pdf" | "revoke" | { item: OrderItem }>(null);
  const [busy, setBusy] = useState(false);
  const offer = order.offer;
  const lang = offer?.lang ?? "uz";
  const status = offerStatus(offer);
  const fail = (e: unknown) => toast({ id: Date.now(), text: e instanceof ApiError ? e.message : "Saqlab boʻlmadi" });

  function saved(r: Saved, text?: string) {
    onOrder(r.order);
    dataChanged();
    const w = r.warnings ?? [];
    const extra = w.includes("overpaid") ? " · toʻlov summadan oshdi" : w.includes("deposit_exceeds_total") ? " · avans summadan katta" : "";
    if (text || extra) toast({ id: Date.now(), text: `${text ?? "Saqlandi"}${extra}` });
  }

  async function ensure(l: "uz" | "ru" = lang) {
    const r = await api<Saved>(`/api/panel/orders/${order.id}/offer`, { body: { lang: l } });
    onOrder(r.order);
    return r.order.offer!;
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  function send() {
    // the link already exists here, so the chat opens inside the same tap (iOS drops it after an await)
    const text = offerMessage({ client: order.client, date: order.date, eventType: order.eventType, studio: ctx?.studio.name ?? "", url: offer!.url }, offer!.lang);
    void copy(text);
    const url = `https://t.me/${order.phone}`;
    const wa = window.Telegram?.WebApp;
    if (wa?.openTelegramLink) wa.openTelegramLink(url);
    else window.open(url, "_blank", "noopener");
    toast({ id: Date.now(), text: "Matn nusxalandi — chatga qoʻying va yuboring" });
  }

  const menu = [
    { label: order.deposit != null ? "Avansni oʻzgartirish" : "Avans belgilash", icon: <StudioIcon name="wallet" variant="Filled" />, onSelect: () => setLayer("deposit") },
    ...(offer
      ? [
          {
            label: offer.lang === "uz" ? "Taklif tili: ruschaga" : "Taklif tili: oʻzbekchaga",
            icon: <StudioIcon name="history" />,
            onSelect: () =>
              void ensure(offer.lang === "uz" ? "ru" : "uz")
                .then((o) => toast({ id: Date.now(), text: o.lang === "ru" ? "Taklif endi ruscha" : "Taklif endi oʻzbekcha" }))
                .catch(fail),
          },
          { label: "Havolani oʻchirish", icon: <StudioIcon name="cross" />, danger: true, onSelect: () => setLayer("revoke") },
        ]
      : []),
  ];

  return (
    <Overlay title="Smeta" onBack={onBack} onClose={onClose} actions={<Menu label="Smeta amallari" items={menu} />}>
      <div className="ds-mobile-only">
        <Button variant="ghost" icon={<StudioIcon name="chevron-left" />} onClick={onBack}>
          Buyurtmaga qaytish
        </Button>
      </div>
      <OrderHead order={order} />

      <section className="ds-stack" aria-labelledby="sm-items" style={{ gap: 0 }}>
        <h3 id="sm-items" className="ds-caps ds-tertiary">
          Pozitsiyalar · {order.items.length}
        </h3>
        {order.items.length === 0 && (
          <p className="ds-body ds-secondary" style={{ paddingTop: "var(--ds-space-8)" }}>
            Nimalar kirishini qatorma-qator yozing — summa ulardan hisoblanadi
            {order.total > 0 ? ` (hozir ${groupThousands(order.total)} soʻm qoʻlda kiritilgan)` : ""}.
          </p>
        )}
        {order.items.map((i) => (
          <button key={i.id} type="button" className="ds-line" onClick={() => setLayer({ item: i })} aria-label={`${i.title}, ${groupThousands(lineTotal(i))} soʻm — tahrirlash`}>
            <span>
              <span className="ds-body-medium">{i.title}</span>
              <span className="ds-body-sm ds-secondary">{[i.detail, `${i.qty} × ${groupThousands(i.unitPrice)}`].filter(Boolean).join(" · ")}</span>
            </span>
            <b>{groupThousands(lineTotal(i))}</b>
          </button>
        ))}
      </section>
      <div>
        <Button variant="ghost" icon={<StudioIcon name="plus" />} onClick={() => setLayer("add")} data-autofocus={order.items.length === 0 || undefined}>
          Pozitsiya qoʻshish
        </Button>
      </div>

      <section className="ds-sumcard" aria-label="Jami">
        <div>
          <span className="ds-body-strong">Jami</span>
          <b className="ds-h3 ds-tabular">{groupThousands(order.total)} soʻm</b>
        </div>
        <div>
          <span className="ds-body ds-secondary">Avans (taklifda)</span>
          <button type="button" className="ds-sumcard-link" onClick={() => setLayer("deposit")}>
            {order.deposit != null ? groupThousands(order.deposit) : "Belgilash"}
          </button>
        </div>
      </section>

      <section className="ds-stack" aria-labelledby="sm-offer" style={{ gap: "var(--ds-space-8)" }}>
        <h3 id="sm-offer" className="ds-caps ds-tertiary">
          Taklif
        </h3>
        <p className="ds-body-strong" data-accepted={offer?.acceptedAt ? "" : undefined}>
          {status.title}
        </p>
        <p className="ds-body-sm ds-secondary">{status.line}</p>
        <div className="ds-two" style={{ marginTop: "var(--ds-space-8)" }}>
          <Button variant="secondary" block icon={<StudioIcon name="receipt" />} onClick={() => setLayer("pdf")}>
            PDF smeta
          </Button>
          <Button
            variant="secondary"
            block
            loading={busy}
            icon={<StudioIcon name="clipboard-text" />}
            onClick={async () => {
              setBusy(true);
              try {
                const o = offer ?? (await ensure());
                toast({ id: Date.now(), text: (await copy(o.url)) ? "Havola nusxalandi" : o.url });
              } catch (e) {
                fail(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Havolani nusxalash
          </Button>
        </div>
      </section>

      <div className="ds-sticky-foot">
        {offer ? (
          <Button size="l" block icon={<StudioIcon name="send" variant="Filled" />} onClick={send}>
            Mijozga Telegram’da yuborish
          </Button>
        ) : (
          <Button
            size="l"
            block
            loading={busy}
            icon={<StudioIcon name="send" variant="Filled" />}
            onClick={async () => {
              setBusy(true);
              try {
                await ensure();
                toast({ id: Date.now(), text: "Havola tayyor — endi mijozga yuboring" });
              } catch (e) {
                fail(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Taklif havolasini yaratish
          </Button>
        )}
      </div>

      {(layer === "add" || (layer && typeof layer === "object")) && (
        <ItemDialog
          order={order}
          item={typeof layer === "object" ? layer.item : null}
          onClose={() => setLayer(null)}
          onSaved={(r, text) => {
            setLayer(null);
            saved(r, text);
          }}
        />
      )}
      {layer === "deposit" && (
        <DepositDialog
          order={order}
          onClose={() => setLayer(null)}
          onSaved={(r) => {
            setLayer(null);
            saved(r, "Avans saqlandi");
          }}
        />
      )}
      {layer === "pdf" && (
        <SmetaDialog
          order={order}
          onClose={() => setLayer(null)}
          onSent={(text) => {
            setLayer(null);
            toast({ id: Date.now(), text });
          }}
        />
      )}
      {layer === "revoke" && (
        <ConfirmDialog
          title="Havolani oʻchirasizmi?"
          description="Mijozga yuborilgan havola ochilmay qoladi. Keyin yangisini yaratish mumkin."
          confirm="Oʻchirish"
          tone="destructive"
          onClose={() => setLayer(null)}
          onConfirm={async () => {
            const r = await api<Saved>(`/api/panel/orders/${order.id}/offer`, { method: "DELETE", body: {} });
            setLayer(null);
            saved(r, "Havola oʻchirildi");
          }}
        />
      )}
    </Overlay>
  );
}

/* Pozitsiya: nomi · izoh · soni × narxi (live line total) */
function ItemDialog({ order, item, onClose, onSaved }: { order: OrderFull; item: OrderItem | null; onClose(): void; onSaved(r: Saved, text: string): void }) {
  const [title, setTitle] = useState(item?.title ?? "");
  const [detail, setDetail] = useState(item?.detail ?? "");
  const [qty, setQty] = useState(String(item?.qty ?? 1));
  const [price, setPrice] = useState<number | null>(item?.unitPrice ?? null);
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const n = Math.max(0, Math.floor(Number(qty) || 0));
  const line = n * (price ?? 0);
  // the first line replaces a hand-entered sum: say so before it happens
  const replacesManual = !item && order.items.length === 0 && order.total > 0;
  const next = itemsTotal(order.items.filter((i) => i.id !== item?.id)) + line;

  if (confirmDel)
    return (
      <ConfirmDialog
        title="Pozitsiyani oʻchirasizmi?"
        description={`«${item!.title}» smetadan olib tashlanadi, jami qayta hisoblanadi.`}
        confirm="Oʻchirish"
        tone="destructive"
        onClose={() => setConfirmDel(false)}
        onConfirm={async () => {
          const r = await api<Saved>(`/api/panel/orders/${order.id}/items/${item!.id}`, { method: "DELETE", body: {} });
          onSaved(r, "Pozitsiya oʻchirildi");
        }}
      />
    );

  return (
    <Modal title={item ? "Pozitsiya" : "Pozitsiya qoʻshish"} onClose={onClose}>
      <form
        className="ds-form"
        style={{ gap: "var(--ds-space-16)" }}
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          setErrors({});
          try {
            const payload = { title, detail: detail.trim() || null, qty: n, unitPrice: price ?? 0 };
            const r = item
              ? await api<Saved>(`/api/panel/orders/${order.id}/items/${item.id}`, { method: "PATCH", body: payload })
              : await api<Saved>(`/api/panel/orders/${order.id}/items`, { body: payload });
            onSaved(r, item ? "Saqlandi" : "Pozitsiya qoʻshildi");
          } catch (e2) {
            if (e2 instanceof ApiError && e2.fields) setErrors(e2.fields);
            else setErr(e2 instanceof ApiError ? e2.message : "Saqlab boʻlmadi");
            setBusy(false);
          }
        }}
      >
        <Field label="Nomi" error={errors.title}>
          {(a) => <input {...a} className="ds-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Masalan: Kirish arkasi" data-autofocus autoComplete="off" />}
        </Field>
        <Field label="Izoh · ixtiyoriy" error={errors.detail} hint="Mijoz ham koʻradi">
          {(a) => <input {...a} className="ds-input" value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={80} placeholder="Masalan: oq va shaftoli" autoComplete="off" />}
        </Field>
        <div className="ds-pair">
          <Field label="Soni" error={errors.qty}>
            {(a) => <input {...a} className="ds-input" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, "").slice(0, 6))} />}
          </Field>
          <Field label="Narxi (bittasi)" error={errors.unitPrice}>
            {(a) => <MoneyInput {...a} value={price} onChange={setPrice} placeholder="0" />}
          </Field>
        </div>
        <p className="ds-sumline" aria-live="polite">
          <span>Qator summasi</span>
          <b>{groupThousands(line)} soʻm</b>
        </p>
        {replacesManual && (
          <p className="ds-body-sm ds-secondary">
            Buyurtma summasi ({groupThousands(order.total)} soʻm) endi smetadan hisoblanadi: {groupThousands(next)} soʻm.
          </p>
        )}
        {err && (
          <p className="ds-alert" role="alert">
            {err}
          </p>
        )}
        <div className="ds-modal-foot">
          {item && (
            <Button variant="ghost" className="ds-foot-start" onClick={() => setConfirmDel(true)} disabled={busy} style={{ color: "var(--ds-text-danger)" }}>
              Oʻchirish
            </Button>
          )}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Bekor
          </Button>
          <Button type="submit" loading={busy} disabled={!title.trim() || n < 1 || price == null}>
            {item ? "Saqlash" : "Qoʻshish"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* Avans the client sees in the offer: "Sanani band qilish uchun avans — …" */
function DepositDialog({ order, onClose, onSaved }: { order: OrderFull; onClose(): void; onSaved(r: Saved): void }) {
  const [value, setValue] = useState<number | null>(order.deposit);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const suggest = [30, 50].map((p) => Math.round((order.total * p) / 100 / 100_000) * 100_000).filter((v, i, a) => v > 0 && a.indexOf(v) === i);
  return (
    <Modal title="Avans" onClose={onClose}>
      <form
        className="ds-form"
        style={{ gap: "var(--ds-space-16)" }}
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            onSaved(await api<Saved>(`/api/panel/orders/${order.id}`, { method: "PATCH", body: { deposit: value } }));
          } catch (e2) {
            setError(e2 instanceof ApiError ? (e2.fields?.deposit ?? e2.message) : "Saqlab boʻlmadi");
            setBusy(false);
          }
        }}
      >
        <p className="ds-body ds-secondary">Mijoz taklifda koʻradi: sanani band qilish uchun qancha avans kerak.</p>
        <Field label="Avans" error={error ?? undefined}>
          {(a) => <MoneyInput {...a} value={value} onChange={setValue} placeholder="0" data-autofocus />}
        </Field>
        {suggest.length > 0 && (
          <div className="ds-chips">
            {suggest.map((v) => (
              <button key={v} type="button" className="ds-chip-btn" aria-pressed={value === v} onClick={() => setValue(v)}>
                {groupThousands(v)}
              </button>
            ))}
          </div>
        )}
        <div className="ds-modal-foot">
          {order.deposit != null && (
            <Button variant="ghost" className="ds-foot-start" onClick={() => setValue(null)} disabled={busy || value == null}>
              Olib tashlash
            </Button>
          )}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Bekor
          </Button>
          <Button type="submit" loading={busy} disabled={value === order.deposit}>
            Saqlash
          </Button>
        </div>
      </form>
    </Modal>
  );
}
