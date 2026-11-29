"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { dayLabel } from "@/lib/dates";
import { eventLabel } from "@/lib/studio/calendar";
import { groupThousands } from "@/lib/studio/orders";
import { Button } from "./Button";
import { Field, MoneyInput } from "./Fields";
import { Menu } from "./Modal";
import { Overlay } from "./Overlay";
import { PhotoField, type Photo } from "./Photo";

type Data = {
  prop: { id: string; name: string; code: string; category: string };
  date: string;
  need: number;
  have: number;
  missing: number;
  orders: { orderId: string; client: string; venue: string | null; eventType: string; qty: number }[];
  alternatives: { id: string; name: string; code: string; free: number }[];
  fixes: { id: string; kind: "rent" | "agreed"; qty: number; note: string | null; expenseId: string | null; at: string; actor: string | null }[];
  canExpense: boolean;
};
type How = "rent" | "swap" | "agreed";

const digits = (v: string) => {
  const d = v.replace(/\D/g, "").slice(0, 5);
  return d === "" ? null : Number(d);
};

/* Figma S7 · Rekvizit · yetishmovchilik (side panel 480, 495:10209): Kerak / Omborda / Yetishmaydi,
   who needs it that day, and three ways out. Rent writes an «Ijara» expense (owner only — money);
   swap moves units to a free item of the same kind; agreeing with the client just marks it covered. */
export function ShortagePanel({ propId, date, onClose, onOpenItem, onDone }: { propId: string; date: string; onClose(): void; onOpenItem(id: string): void; onDone(text: string): void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [how, setHow] = useState<How>("rent");
  const [qty, setQty] = useState<number | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [orderId, setOrderId] = useState("");
  const [alt, setAlt] = useState("");
  const [note, setNote] = useState("");
  const [receipt, setReceipt] = useState<Photo>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<Data>(`/api/panel/props/${propId}/shortage?date=${date}`)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setQty(d.missing || null);
        setOrderId(d.orders[0]?.orderId ?? "");
        setAlt(d.alternatives[0]?.id ?? "");
      })
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : "Yuklab boʻlmadi"));
    return () => {
      alive = false;
    };
  }, [propId, date]);

  const altItem = data?.alternatives.find((a) => a.id === alt);
  const order = data?.orders.find((o) => o.orderId === orderId);
  const solved = data ? data.missing === 0 : false;
  const primary =
    how === "rent" ? (data?.canExpense && amount ? "Ijarani xarajatga yozish" : "Ijarani belgilash") : how === "swap" ? "Almashtirish" : "Hal qilindi";

  async function submit() {
    if (!data || !qty) return;
    setBusy(true);
    setErr(null);
    setErrors({});
    const body =
      how === "rent"
        ? { how, date, qty, amount: data.canExpense && amount ? amount : undefined, orderId: orderId || undefined, receiptFileId: receipt?.id ?? null }
        : how === "swap"
          ? { how, date, qty, orderId, altPropId: alt }
          : { how, date, qty, note: note.trim() || undefined };
    try {
      const d = await api<Data>(`/api/panel/props/${propId}/shortage`, { body });
      setData(d);
      onDone(how === "rent" ? (body.amount ? "Ijara xarajatga yozildi" : "Ijara belgilandi") : how === "swap" ? `${altItem?.name ?? "Buyum"} bilan almashtirildi` : "Hal qilindi deb belgilandi");
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      setErr(e instanceof ApiError ? e.message : "Saqlab boʻlmadi");
      setBusy(false);
    }
  }

  return (
    <Overlay title="Yetishmovchilik" onClose={onClose} actions={data ? <Menu label="Amallar" items={[{ label: "Buyumni ochish", onSelect: () => onOpenItem(propId) }]} /> : undefined}>
      {error ? (
        <div className="ds-stack" role="alert">
          <p className="ds-body-strong">Ochib boʻlmadi</p>
          <p className="ds-body ds-secondary">{error}</p>
        </div>
      ) : !data ? (
        <div className="ds-stack" aria-busy>
          <span className="ds-skeleton" style={{ height: 36, width: 260 }} />
          <span className="ds-skeleton" style={{ height: 72, borderRadius: "var(--ds-radius-md)" }} />
          <span className="ds-skeleton" style={{ height: 200, borderRadius: "var(--ds-radius-lg)" }} />
        </div>
      ) : (
        <>
          <div>
            <p className="ds-h1">{data.prop.name}</p>
            <p className="ds-body ds-secondary">
              {dayLabel(date)}
              {data.orders.length > 1 ? ` · ${data.orders.length} ta tadbir bir kunda` : data.orders[0] ? ` · ${data.orders[0].client}` : ""}
            </p>
          </div>
          <div className="ds-rk-stats">
            <div>
              <b>{data.need}</b>
              <span>Kerak</span>
            </div>
            <div>
              <b>{data.have}</b>
              <span>Omborda</span>
            </div>
            <div data-tone={solved ? "ok" : "due"}>
              <b>{solved ? "✓" : data.missing}</b>
              <span>{solved ? "Hal qilingan" : "Yetishmaydi"}</span>
            </div>
          </div>

          <section className="ds-ep-sec" aria-labelledby="sh-day">
            <h3 className="ds-ep-head">
              <span id="sh-day" className="ds-caps">
                Shu kuni
              </span>
            </h3>
            <ul className="ds-ep-list" data-plain>
              {data.orders.map((o) => (
                <li key={o.orderId}>
                  <span>
                    <b>{o.client}</b>
                    <small>{[o.venue, eventLabel(o.eventType)].filter(Boolean).join(" · ")}</small>
                  </span>
                  <b>× {o.qty}</b>
                </li>
              ))}
            </ul>
          </section>

          {data.fixes.length > 0 && (
            <section className="ds-ep-sec" aria-labelledby="sh-fixed">
              <h3 className="ds-ep-head">
                <span id="sh-fixed" className="ds-caps">
                  Hal qilingan
                </span>
              </h3>
              <ul className="ds-ep-list" data-plain>
                {data.fixes.map((f) => (
                  <li key={f.id}>
                    <span>
                      <b>{f.kind === "rent" ? "Ijara" : "Mijoz bilan kelishildi"}</b>
                      <small>{[f.note, f.actor?.split(" ")[0], f.expenseId ? "xarajatga yozilgan" : null].filter(Boolean).join(" · ")}</small>
                    </span>
                    <b>+ {f.qty}</b>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!solved && (
            <section className="ds-ep-sec" aria-labelledby="sh-fix">
              <h3 className="ds-ep-head">
                <span id="sh-fix" className="ds-caps">
                  Yechim
                </span>
              </h3>
              <div className="ds-fixes" role="radiogroup" aria-labelledby="sh-fix">
                <Option on={how === "rent"} onPick={() => setHow("rent")} title="Ijaraga olish">
                  {`${data.missing} ta · ${data.canExpense ? "xarajatga yoziladi" : "xarajatni egasi yozadi"}`}
                </Option>
                <Option on={how === "swap"} onPick={() => setHow("swap")} title="Boshqasi bilan almashtirish" disabled={!data.alternatives.length}>
                  {data.alternatives[0] ? `${data.alternatives[0].name} · ${data.alternatives[0].free} tasi shu kuni boʻsh` : "Shu kuni boʻsh oʻxshash buyum yoʻq"}
                </Option>
                <Option on={how === "agreed"} onPick={() => setHow("agreed")} title="Mijoz bilan kelishish">
                  Bir tadbirga kamroq yoki boshqa rang
                </Option>
              </div>

              <div className="ds-form ds-fix-form">
                {how === "swap" && (
                  <Field label="Oʻrniga" error={errors.altPropId}>
                    {(a) => (
                      <span className="ds-select ds-xp-select">
                        <select {...a} value={alt} onChange={(e) => setAlt(e.target.value)}>
                          {data.alternatives.map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.name} · {x.free} tasi boʻsh
                            </option>
                          ))}
                        </select>
                      </span>
                    )}
                  </Field>
                )}
                {(how === "swap" || (how === "rent" && data.canExpense)) && data.orders.length > 1 && (
                  <Field label="Tadbir" error={errors.orderId}>
                    {(a) => (
                      <span className="ds-select ds-xp-select">
                        <select {...a} value={orderId} onChange={(e) => setOrderId(e.target.value)}>
                          {data.orders.map((o) => (
                            <option key={o.orderId} value={o.orderId}>
                              {o.client} · {o.qty} ta
                            </option>
                          ))}
                        </select>
                      </span>
                    )}
                  </Field>
                )}
                <div className={how === "rent" && data.canExpense ? "ds-pair" : undefined}>
                  <Field label="Soni" error={errors.qty} hint={how === "swap" && altItem && order ? `Koʻpi bilan ${Math.min(altItem.free, order.qty)}` : undefined}>
                    {(a) => (
                      <div className="ds-affix">
                        <input {...a} className="ds-input" inputMode="numeric" autoComplete="off" value={qty ?? ""} onChange={(e) => setQty(digits(e.target.value))} />
                        <span aria-hidden>dona</span>
                      </div>
                    )}
                  </Field>
                  {how === "rent" && data.canExpense && (
                    <Field label="Ijara narxi" error={errors.amount} hint="Boʻsh qoldirsangiz, xarajat yozilmaydi">
                      {(a) => <MoneyInput {...a} value={amount} onChange={setAmount} placeholder="0" />}
                    </Field>
                  )}
                </div>
                {how === "rent" && data.canExpense && amount ? (
                  <PhotoField kind="receipt" value={receipt} onChange={setReceipt} onBusy={setUploading} title="Chek rasmini qoʻshish" done="Chek qoʻshildi" />
                ) : null}
                {how === "agreed" && (
                  <Field label="Izoh" error={errors.note}>
                    {(a) => <input {...a} className="ds-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Masalan: Versal 24 oʻrniga 12 ta oladi" maxLength={200} />}
                  </Field>
                )}
                {how === "rent" && amount ? <p className="ds-body-sm ds-secondary">«Ijara» xarajati: {groupThousands(amount)} soʻm, bugungi sana bilan.</p> : null}
              </div>
              {err && (
                <p className="ds-alert" role="alert">
                  {err}
                </p>
              )}
            </section>
          )}
        </>
      )}
      {data && (
        <div className="ds-sticky-foot">
          <div className="ds-two">
            <Button variant="secondary" size="l" onClick={onClose}>
              {solved ? "Yopish" : "Keyinroq"}
            </Button>
            {!solved && (
              <Button size="l" loading={busy} disabled={uploading || !qty || (how === "swap" && (!alt || !orderId))} onClick={submit}>
                {primary}
              </Button>
            )}
          </div>
        </div>
      )}
    </Overlay>
  );
}

function Option({ on, onPick, title, children, disabled }: { on: boolean; onPick(): void; title: string; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={on} className="ds-fix" onClick={onPick} disabled={disabled}>
      <span className="ds-fix-dot" aria-hidden />
      <span>
        <b>{title}</b>
        <small>{children}</small>
      </span>
    </button>
  );
}
