"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { dayShort, todayISO } from "@/lib/dates";
import { HOLD_DAYS, holdState, LOST_REASONS, sourceLabel } from "@/lib/studio/leads";
import { groupThousands, PAYMENT_METHODS } from "@/lib/studio/orders";
import { Button } from "./Button";
import { dataChanged, type OrderFull } from "./data";
import { DateInput, Field, MoneyInput } from "./Fields";
import { StudioIcon } from "./icons";
import { Menu, Modal } from "./Modal";
import { OrderHead } from "./OrderHead";
import { Overlay } from "./Overlay";
import { offerStatus } from "./Smeta";
import type { ToastMsg } from "./Toast";

/* Figma v1.1 · B2 "Soʻrov (panel)": client + contact, the date hold, the note, smeta va taklif,
   sticky "Avans olindi → buyurtma". ⋯: Tahrirlash · Tarix · Yoʻqotildi (or Qayta ochish). */
type Saved = { order: OrderFull; warnings?: string[] };
const tashkent = (iso: string) => new Date(new Date(iso).getTime() + 5 * 3_600_000).toISOString();
const notify = (toast: (t: ToastMsg) => void, text: string) => toast({ id: Date.now(), text });
const until = (iso: string) => `${dayShort(tashkent(iso).slice(0, 10))}, ${tashkent(iso).slice(11, 16)} gacha`;

export function LeadPanel({
  order,
  onOrder,
  onClose,
  onEdit,
  onHistory,
  onSmeta,
  toast,
}: {
  order: OrderFull;
  onOrder(o: OrderFull): void;
  onClose(): void;
  onEdit(): void;
  onHistory(): void;
  onSmeta(): void;
  toast(t: ToastMsg): void;
}) {
  const [layer, setLayer] = useState<null | "convert" | "lost">(null);
  const [busy, setBusy] = useState<number | null>(null);
  const lead = order.lead!;
  const lost = Boolean(lead.lostAt);
  const hold = holdState(lead.holdUntil);
  const offer = offerStatus(order.offer);
  const src = sourceLabel(order.source);
  const say = (text: string) => notify(toast, text);

  async function holdFor(days: number) {
    setBusy(days);
    try {
      const r = await api<Saved>(`/api/panel/orders/${order.id}/hold`, { body: { days } });
      onOrder(r.order);
      dataChanged();
      say(days ? (r.warnings?.includes("capacity_exceeded") ? `Sana ${days} kunga ushlandi · bu kunda sigʻim toʻlgan` : `Sana ${days} kunga ushlandi`) : "Sana boʻshatildi");
    } catch (e) {
      say(e instanceof ApiError ? e.message : "Saqlab boʻlmadi");
    } finally {
      setBusy(null);
    }
  }

  const menu = [
    { label: "Tahrirlash", icon: <StudioIcon name="edit" />, onSelect: onEdit },
    { label: "Tarix", icon: <StudioIcon name="history" />, onSelect: onHistory },
    lost
      ? {
          label: "Qayta ochish",
          icon: <StudioIcon name="refresh-cw" />,
          onSelect: () =>
            void api<Saved>(`/api/panel/orders/${order.id}/lost`, { method: "DELETE", body: {} })
              .then((r) => (onOrder(r.order), dataChanged(), say("Soʻrov qayta ochildi")))
              .catch(() => say("Saqlab boʻlmadi")),
        }
      : { label: "Yoʻqotildi", icon: <StudioIcon name="cross" />, danger: true, onSelect: () => setLayer("lost") },
  ];

  return (
    <Overlay title="Soʻrov" onClose={onClose} actions={<Menu label="Amallar" items={menu} />}>
      <OrderHead order={order} />

      <div className="ds-client">
        <h3>{order.client}</h3>
        <p className="ds-body ds-secondary">
          {[src && `${src}${order.sourceNote ? `: ${order.sourceNote}` : ""}`, order.phone.replace(/^(\+998)(\d{2})(\d{3})(\d{2})(\d{2})$/, "$1 $2 $3 $4 $5")].filter(Boolean).join(" · ")}
        </p>
      </div>
      <div className="ds-two">
        <a className="ds-btn" data-style="secondary" href={`tel:${order.phone}`}>
          <StudioIcon name="phone" variant="Filled" />
          <span>Qoʻngʻiroq</span>
        </a>
        <a className="ds-btn" data-style="secondary" href={`https://t.me/${order.phone}`} target="_blank" rel="noreferrer">
          <StudioIcon name="send" variant="Filled" />
          <span>Telegram</span>
        </a>
      </div>

      {lost ? (
        <section className="ds-hold" data-off aria-label="Yoʻqotilgan">
          <span className="ds-caps">Yoʻqotilgan · {dayShort(tashkent(lead.lostAt!).slice(0, 10))}</span>
          <p className="ds-body-strong">{lead.lostReason ?? "Sabab koʻrsatilmagan"}</p>
          <p className="ds-body-sm ds-secondary">Sana boʻshatilgan, mijozdagi taklif havolasi yopilgan. ⋯ → Qayta ochish.</p>
        </section>
      ) : hold?.active ? (
        <section className="ds-hold" aria-label="Sana ushlangan">
          <span className="ds-caps">Sana ushlangan</span>
          <p className="ds-body-strong">{dayShort(order.date)} bu mijoz uchun ushlab turilibdi</p>
          <p className="ds-body-sm ds-secondary">
            {hold.label.replace("Ushlangan · ", "Yana ")} · {until(lead.holdUntil!)} · {lead.freeSlots ? `kunda yana ${lead.freeSlots} joy bor` : "kun toʻla"}
          </p>
          <div>
            <Button variant="secondary" loading={busy === 3} onClick={() => holdFor(3)}>
              3 kunga uzaytirish
            </Button>
            <Button variant="ghost" loading={busy === 0} onClick={() => holdFor(0)}>
              Boʻshatish
            </Button>
          </div>
        </section>
      ) : (
        <section className="ds-hold" data-off aria-label="Sana">
          <span className="ds-caps">{hold ? "Ushlash tugadi" : "Sana ushlanmagan"}</span>
          <p className="ds-body-sm ds-secondary">
            {lead.freeSlots ? `${dayShort(order.date)}da yana ${lead.freeSlots} joy bor.` : `${dayShort(order.date)} toʻla.`} Ushlasangiz, bu kunlarda sana shu mijozga band koʻrinadi.
          </p>
          <div>
            {HOLD_DAYS.map((d) => (
              <Button key={d} variant="secondary" loading={busy === d} onClick={() => holdFor(d)}>
                {d} kun
              </Button>
            ))}
          </div>
        </section>
      )}

      {order.notes && (
        <section className="ds-stack">
          <h3 className="ds-caps ds-tertiary">Izoh</h3>
          <p className="ds-body">{order.notes}</p>
        </section>
      )}

      <section className="ds-stack" aria-labelledby="lead-offer" style={{ gap: "var(--ds-space-8)" }}>
        <h3 id="lead-offer" className="ds-caps ds-tertiary">
          Smeta va taklif
        </h3>
        <div className="ds-leadrow">
          <div>
            <span className="ds-body-strong">
              {order.total > 0 ? `${groupThousands(order.total)}${order.items.length ? ` · ${order.items.length} pozitsiya` : " · taxminiy"}` : "Hali smeta yoʻq"}
            </span>
            <span className="ds-body-sm ds-secondary">{order.offer ? `${offer.title} · ${offer.line}` : "Smeta tuzib, mijozga havola yuboring"}</span>
          </div>
          <Button variant="secondary" onClick={onSmeta} disabled={lost}>
            Ochish
          </Button>
        </div>
      </section>

      {!lost && (
        <div className="ds-sticky-foot">
          <Button size="l" block onClick={() => setLayer("convert")} data-autofocus>
            Avans olindi → buyurtma
          </Button>
        </div>
      )}

      {layer === "convert" && (
        <ConvertDialog
          order={order}
          onClose={() => setLayer(null)}
          onSaved={(r) => {
            setLayer(null);
            onOrder(r.order);
            dataChanged();
            say(r.warnings?.includes("capacity_exceeded") ? "Buyurtma boʻldi · bu kunda sigʻim toʻlgan" : "Buyurtma boʻldi — kalendarda band");
          }}
        />
      )}
      {layer === "lost" && (
        <LostDialog
          order={order}
          onClose={() => setLayer(null)}
          onSaved={(r) => {
            setLayer(null);
            onOrder(r.order);
            dataChanged();
            say("Yoʻqotilgan deb belgilandi");
          }}
        />
      )}
    </Overlay>
  );
}

/* "Avans olindi → buyurtma": the avans becomes the first payment (0 = convert without money) */
function ConvertDialog({ order, onClose, onSaved }: { order: OrderFull; onClose(): void; onSaved(r: Saved): void }) {
  const [amount, setAmount] = useState<number | null>(order.deposit ?? null);
  const [method, setMethod] = useState<"cash" | "card" | "transfer">("cash");
  const [paidOn, setPaidOn] = useState(todayISO());
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal title="Buyurtmaga aylantirish" onClose={onClose}>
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
            onSaved(await api<Saved>(`/api/panel/orders/${order.id}/convert`, { body: { amount: amount ?? 0, method, paidOn } }));
          } catch (e2) {
            if (e2 instanceof ApiError && e2.fields) setErrors(e2.fields);
            else setErr(e2 instanceof ApiError ? e2.message : "Saqlab boʻlmadi");
            setBusy(false);
          }
        }}
      >
        <p className="ds-body ds-secondary">Sana band boʻladi, soʻrov «Kelgusi» buyurtmalarga oʻtadi. Avans birinchi toʻlov boʻlib yoziladi.</p>
        <Field label="Avans" error={errors.amount} hint={order.deposit ? `Taklifda: ${groupThousands(order.deposit)} soʻm` : undefined}>
          {(a) => <MoneyInput {...a} value={amount} onChange={setAmount} placeholder="0" data-autofocus />}
        </Field>
        <div className="ds-pair">
          <div className="ds-field">
            <span className="ds-label ds-secondary" id="cv-method">
              Usul
            </span>
            <div className="ds-segment" role="radiogroup" aria-labelledby="cv-method" style={{ margin: 0, padding: "var(--ds-space-4)", background: "var(--ds-bg-surface)" }}>
              {PAYMENT_METHODS.map((m) => (
                <button key={m.value} type="button" role="radio" aria-checked={method === m.value} onClick={() => setMethod(m.value)} style={{ height: 36 }}>
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <Field label="Sana" error={errors.paidOn}>
            {(a) => <DateInput {...a} value={paidOn} max={todayISO()} onChange={setPaidOn} />}
          </Field>
        </div>
        {err && (
          <p className="ds-alert" role="alert">
            {err}
          </p>
        )}
        <div className="ds-modal-foot">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Bekor
          </Button>
          <Button type="submit" loading={busy}>
            {amount ? "Buyurtma qilish" : "Avanssiz buyurtma qilish"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function LostDialog({ order, onClose, onSaved }: { order: OrderFull; onClose(): void; onSaved(r: Saved): void }) {
  const [reason, setReason] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const text = reason === "boshqa" ? other.trim() : reason;
  return (
    <Modal title="Yoʻqotildi" onClose={onClose}>
      <div className="ds-form" style={{ gap: "var(--ds-space-16)" }}>
        <p className="ds-body ds-secondary">Sana boʻshaydi, mijozdagi taklif havolasi yopiladi. Sabab keyin qayerda yutqazayotganingizni koʻrsatadi.</p>
        <div className="ds-chips" role="radiogroup" aria-label="Sabab">
          {[...LOST_REASONS, "boshqa"].map((r) => (
            <button key={r} type="button" role="radio" className="ds-chip-btn" aria-checked={reason === r} onClick={() => setReason(r)}>
              {r === "boshqa" ? "Boshqa" : r}
            </button>
          ))}
        </div>
        {reason === "boshqa" && (
          <Field label="Sabab">
            {(a) => <input {...a} className="ds-input" value={other} onChange={(e) => setOther(e.target.value)} maxLength={120} autoFocus />}
          </Field>
        )}
        {err && (
          <p className="ds-alert" role="alert">
            {err}
          </p>
        )}
        <div className="ds-modal-foot">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Bekor
          </Button>
          <Button
            variant="destructive"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                onSaved(await api<Saved>(`/api/panel/orders/${order.id}/lost`, { body: { reason: text || null } }));
              } catch (e) {
                setErr(e instanceof ApiError ? e.message : "Saqlab boʻlmadi");
                setBusy(false);
              }
            }}
          >
            Yoʻqotildi
          </Button>
        </div>
      </div>
    </Modal>
  );
}
