"use client";

import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { addDays, todayISO } from "@/lib/dates";
import { freeSlots, STUDIO_EVENTS } from "@/lib/studio/calendar";
import { groupThousands } from "@/lib/studio/orders";
import { HOLD_DAYS, INQUIRY_SOURCES } from "@/lib/studio/leads";
import { FIELD_LABEL, looksLikeOrder, missingKeyFields, parseOrder, type ParsedOrder } from "@/lib/studio/parseOrder";
import { Button } from "./Button";
import { dataChanged, fetchMonth, monthCache, monthKey, type OrderFull } from "./data";
import { DateInput, Field, formatPhone, MoneyInput, PhoneInput } from "./Fields";
import { StudioIcon } from "./icons";
import { ConfirmDialog } from "./Modal";
import { Overlay } from "./Overlay";
import { useStudio } from "./PanelProvider";

/* Figma S5 · Yangi buyurtma / Tahrirlash. Groups Mijoz · Tadbir · Pul, live "Qoldiq",
   capacity of the chosen day, unsaved-changes guard. Server-confirmed save, then every screen refetches. */

const CHIP_EVENTS = ["toy", "qiz-uzatar", "tugilgan-kun", "boshqa"];

type Form = {
  clientName: string; clientPhone: string; eventDate: string; eventType: string; guests: string; venue: string; notes: string; total: number | null; advance: number | null;
  source: string | null; sourceNote: string; holdDays: number;
};

export type SavedOrder = { order: OrderFull; warnings: string[] };

/* Forward → buyurtma: a draft from the bot, or text pasted into the form (parsed in the browser) */
export type Prefill = { draftId?: string; parsed: ParsedOrder };
type FilledFrom = { source: "telegram" | "paste"; missing: string[] };

/* Fill only what the studio hasn't touched: a field still equal to its starting value */
function applyParsed(f: Form, base: Form, p: ParsedOrder): Form {
  const keep = <K extends keyof Form>(k: K, v: Form[K] | undefined) => (v != null && v !== "" && f[k] === base[k] ? v : f[k]);
  return {
    ...f,
    clientName: keep("clientName", p.clientName),
    clientPhone: keep("clientPhone", p.clientPhone && formatPhone(p.clientPhone)),
    eventDate: keep("eventDate", p.eventDate),
    eventType: keep("eventType", p.eventType),
    guests: keep("guests", p.guests != null ? String(p.guests) : undefined),
    venue: keep("venue", p.venue),
    total: keep("total", p.total),
    advance: keep("advance", p.advance),
  };
}
const missingLabels = (p: ParsedOrder) => missingKeyFields(p).map((k) => FIELD_LABEL[k]);

export function OrderForm({
  initial,
  date,
  prefill,
  lead: leadMode,
  onClose,
  onSaved,
}: {
  initial?: OrderFull;
  date?: string;
  prefill?: Prefill;
  lead?: boolean; // a new Soʻrov instead of an order

  onClose(): void;
  onSaved(r: SavedOrder): void;
}) {
  const ctx = useStudio();
  const edit = Boolean(initial);
  const lead = edit ? initial!.status === "inquiry" : Boolean(leadMode);
  const blank: Form = useMemo(
    () => ({
      clientName: initial?.client ?? "",
      clientPhone: initial ? formatPhone(initial.phone) : "",
      eventDate: initial?.date ?? date ?? addDays(todayISO(), 1),
      eventType: initial?.eventType ?? "toy",
      guests: initial?.guests ? String(initial.guests) : "",
      venue: initial?.venue ?? "",
      notes: initial?.notes ?? "",
      total: initial?.total ?? null,
      advance: null,
      source: initial?.source ?? (prefill ? "telegram" : null),
      sourceNote: initial?.sourceNote ?? "",
      holdDays: 3,
    }),
    [initial, date, prefill],
  );
  // a bot draft is the starting point (closing without saving loses nothing — the draft stays in Telegram)
  const start = useMemo(() => (prefill ? applyParsed(blank, blank, prefill.parsed) : blank), [blank, prefill]);
  const [f, setF] = useState<Form>(start);
  const [filledFrom, setFilledFrom] = useState<FilledFrom | null>(prefill ? { source: "telegram", missing: missingLabels(prefill.parsed) } : null);
  const [paste, setPaste] = useState<{ text: string; error?: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [guard, setGuard] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    if (errors[k] || (k === "advance" && errors["advance.amount"]))
      setErrors((prev) => {
        const next = { ...prev };
        delete next[k];
        if (k === "advance") delete next["advance.amount"];
        return next;
      });
  };
  const dirty = JSON.stringify(f) !== JSON.stringify(start);

  // capacity of the chosen day, from the calendar month cache (fetched if missing)
  const studioId = ctx?.studio.id;
  const month = f.eventDate.slice(0, 7);
  const [monthVersion, setMonthVersion] = useState(0);
  useEffect(() => {
    if (!studioId || monthCache.has(monthKey(studioId, month))) return;
    let alive = true;
    fetchMonth(studioId, month)
      .then(() => alive && setMonthVersion((n) => n + 1))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [studioId, month]);
  const day = useMemo(() => {
    void monthVersion;
    if (!studioId) return null;
    const m = monthCache.get(monthKey(studioId, month));
    if (!m) return null;
    const d = m.days.find((x) => x.date === f.eventDate);
    const load = (d?.orders ?? []).filter((o) => o.id !== initial?.id).length;
    return { load, blocked: Boolean(d?.blocked), capacity: m.capacity };
  }, [studioId, month, f.eventDate, initial?.id, monthVersion]);

  const fromSmeta = edit && !!initial?.items.length; // the sum belongs to the smeta lines
  const balance = (f.total ?? 0) - (edit ? (initial?.paid ?? 0) : (f.advance ?? 0));
  const events = CHIP_EVENTS.includes(f.eventType) ? CHIP_EVENTS : [...CHIP_EVENTS, f.eventType];

  async function submit() {
    setSaving(true);
    setFormError(null);
    setErrors({});
    const payload = {
      clientName: f.clientName,
      clientPhone: f.clientPhone,
      eventDate: f.eventDate,
      eventType: f.eventType,
      venue: f.venue,
      guests: f.guests ? Number(f.guests) : null,
      notes: f.notes,
      total: f.total ?? (lead ? 0 : undefined),
      source: f.source,
      sourceNote: f.sourceNote,
      ...(!edit && !lead && f.advance ? { advance: { amount: f.advance, method: "cash" } } : {}),
      ...(!edit && lead ? { inquiry: { holdDays: f.holdDays } } : {}),
      ...(!edit && prefill?.draftId ? { draftId: prefill.draftId } : {}),
    };
    try {
      const r = edit
        ? await api<SavedOrder>(`/api/panel/orders/${initial!.id}`, { method: "PATCH", body: payload })
        : await api<SavedOrder>("/api/panel/orders", { body: payload });
      dataChanged();
      onSaved(r);
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      else setFormError(e instanceof ApiError ? e.message : "Saqlab boʻlmadi. Qayta urinib koʻring.");
      setSaving(false);
    }
  }

  const close = () => (dirty && !saving ? setGuard(true) : onClose());

  function fillFromPaste() {
    const p = parseOrder(paste?.text ?? "");
    if (!looksLikeOrder(p)) {
      setPaste((s) => s && { ...s, error: "Sana, telefon yoki summa topilmadi. Mijoz yozganini toʻliq qoʻying." });
      return;
    }
    setF((cur) => applyParsed(cur, start, p));
    setFilledFrom({ source: "paste", missing: missingLabels(p) });
    setPaste(null);
  }

  return (
    <Overlay title={edit ? "Tahrirlash" : lead ? "Yangi soʻrov" : "Yangi buyurtma"} onClose={close}>
      <h2 className="ds-h2 ds-mobile-only">{edit ? "Tahrirlash" : lead ? "Yangi soʻrov" : "Yangi buyurtma"}</h2>
      <form
        className="ds-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        style={{ flex: 1, display: "flex", flexDirection: "column" }}
      >
        {filledFrom ? (
          <div className="ds-alert" data-tone="info" role="status">
            <span className="ds-alert-icon" aria-hidden>
              i
            </span>
            <div>
              <b>{filledFrom.source === "telegram" ? "Telegram yozishmasidan toʻldirildi" : "Yozishmadan toʻldirildi"}</b>
              <span>{filledFrom.missing.length ? `Tekshirib saqlang. Topilmadi: ${filledFrom.missing.join(", ")}.` : "Hammasi topildi — tekshirib saqlang."}</span>
            </div>
          </div>
        ) : (
          !edit &&
          (paste ? (
            <section className="ds-paste" aria-label="Yozishmadan toʻldirish">
              <Field label="Mijoz yozishmasi" error={paste.error} hint="Matn qurilmangizdan chiqmaydi — shu yerda oʻqiladi">
                {(a) => (
                  <textarea
                    {...a}
                    className="ds-input"
                    rows={5}
                    value={paste.text}
                    onChange={(e) => setPaste({ text: e.target.value })}
                    placeholder="Telegram yoki Instagram’dagi xabarlarni shu yerga qoʻying"
                    maxLength={4000}
                    autoFocus
                  />
                )}
              </Field>
              <div className="ds-paste-actions">
                <Button type="button" variant="ghost" onClick={() => setPaste(null)}>
                  Bekor qilish
                </Button>
                <Button type="button" disabled={!paste.text.trim()} onClick={fillFromPaste}>
                  Toʻldirish
                </Button>
              </div>
            </section>
          ) : (
            <Button type="button" variant="secondary" icon={<StudioIcon name="clipboard-text" />} onClick={() => setPaste({ text: "" })} className="ds-paste-open">
              Yozishmadan toʻldirish
            </Button>
          ))
        )}
        <section aria-labelledby="f-client">
          <h3 id="f-client" className="ds-caps ds-tertiary">
            Mijoz
          </h3>
          <div className="ds-pair">
            <Field label="Ism" error={errors.clientName}>
              {(a) => <input {...a} className="ds-input" value={f.clientName} onChange={(e) => set("clientName", e.target.value)} autoComplete="off" placeholder="Masalan, Malika Karimova" data-autofocus maxLength={80} />}
            </Field>
            <Field label="Telefon" error={errors.clientPhone}>
              {(a) => <PhoneInput {...a} value={f.clientPhone} onChange={(v) => set("clientPhone", v)} />}
            </Field>
          </div>
        </section>

        <section aria-labelledby="f-event">
          <h3 id="f-event" className="ds-caps ds-tertiary">
            Tadbir
          </h3>
          <div className="ds-pair">
            <Field label="Sana" error={errors.eventDate}>
              {(a) => <DateInput {...a} value={f.eventDate} min={addDays(todayISO(), -730)} max={addDays(todayISO(), 730)} onChange={(v) => set("eventDate", v)} />}
            </Field>
            <Field label="Mehmonlar · ixtiyoriy" error={errors.guests}>
              {(a) => <input {...a} className="ds-input" inputMode="numeric" value={f.guests} onChange={(e) => set("guests", e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="120" />}
            </Field>
          </div>
          {day && (
            <DayCapacity load={day.load} capacity={day.capacity} blocked={day.blocked} />
          )}
          <div className="ds-chips" role="radiogroup" aria-label="Tadbir turi">
            {events.map((slug) => (
              <button key={slug} type="button" role="radio" className="ds-chip-btn" aria-checked={f.eventType === slug} onClick={() => set("eventType", slug)}>
                {STUDIO_EVENTS.find((e) => e.slug === slug)?.label ?? slug}
              </button>
            ))}
          </div>
          {errors.eventType && (
            <p className="ds-helper" data-error>
              {errors.eventType}
            </p>
          )}
          <Field label="Joy" error={errors.venue}>
            {(a) => <input {...a} className="ds-input" value={f.venue} onChange={(e) => set("venue", e.target.value)} placeholder="Toʻyxona yoki manzil" maxLength={120} />}
          </Field>
          <Field label="Izoh · ixtiyoriy" error={errors.notes}>
            {(a) => <textarea {...a} className="ds-input" rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Ranglar, istaklar" maxLength={500} />}
          </Field>
        </section>

        {lead && (
          <section aria-labelledby="f-lead">
            <h3 id="f-lead" className="ds-caps ds-tertiary">
              Soʻrov
            </h3>
            <div className="ds-chips" role="radiogroup" aria-label="Qayerdan keldi">
              {INQUIRY_SOURCES.map((src) => (
                <button key={src.value} type="button" role="radio" className="ds-chip-btn" aria-checked={f.source === src.value} onClick={() => set("source", f.source === src.value ? null : src.value)}>
                  {src.label}
                </button>
              ))}
            </div>
            {f.source && (
              <Field label={f.source === "tavsiya" ? "Kim tavsiya qildi · ixtiyoriy" : "Izoh · ixtiyoriy"} error={errors.sourceNote}>
                {(a) => <input {...a} className="ds-input" value={f.sourceNote} onChange={(e) => set("sourceNote", e.target.value)} maxLength={80} placeholder={f.source === "tavsiya" ? "Masalan, Dilnoza R." : "Masalan, reklama posti"} />}
              </Field>
            )}
            {!edit && (
              <div className="ds-field">
                <span className="ds-label ds-secondary" id="f-hold">
                  Sanani ushlash
                </span>
                <div className="ds-segment" role="radiogroup" aria-labelledby="f-hold" style={{ alignSelf: "flex-start" }}>
                  {[0, ...HOLD_DAYS].map((d) => (
                    <button key={d} type="button" role="radio" aria-checked={f.holdDays === d} onClick={() => set("holdDays", d)}>
                      {d ? `${d} kun` : "Yoʻq"}
                    </button>
                  ))}
                </div>
                <p className="ds-helper">{f.holdDays ? "Bu kunlarda sana shu mijozga band koʻrinadi — boshqasiga va’da bermaysiz." : "Sana band qilinmaydi — faqat roʻyxatda turadi."}</p>
              </div>
            )}
          </section>
        )}

        <section aria-labelledby="f-money">
          <h3 id="f-money" className="ds-caps ds-tertiary">
            Pul
          </h3>
          <div className={edit || lead ? undefined : "ds-pair"}>
            <Field label={lead ? "Taxminiy summa · ixtiyoriy" : "Summa"} error={errors.total} hint={fromSmeta ? `Smetadagi ${initial!.items.length} ta pozitsiyadan hisoblanadi` : undefined}>
              {(a) => <MoneyInput {...a} value={f.total} onChange={(v) => set("total", v)} placeholder="0" readOnly={fromSmeta} />}
            </Field>
            {!edit && !lead && (
              <Field label="Avans · ixtiyoriy" error={errors["advance.amount"]}>
                {(a) => <MoneyInput {...a} value={f.advance} onChange={(v) => set("advance", v)} placeholder="0" />}
              </Field>
            )}
          </div>
          {f.total != null && !lead && (
            <p className="ds-due-line" data-zero={balance <= 0 || undefined} aria-live="polite">
              <span>{balance < 0 ? "Ortiqcha" : "Qoldiq"}</span>
              <b>{groupThousands(Math.abs(balance))} soʻm</b>
            </p>
          )}
        </section>

        {formError && (
          <p className="ds-alert" role="alert">
            {formError}
          </p>
        )}

        <div className="ds-sticky-foot">
          <Button type="submit" size="l" block loading={saving} disabled={edit && !dirty}>
            Saqlash
          </Button>
        </div>
      </form>

      {guard && (
        <ConfirmDialog
          title="Oʻzgarishlar saqlanmasinmi?"
          description="Kiritgan maʼlumotlaringiz yoʻqoladi."
          confirm="Chiqish"
          tone="destructive"
          onClose={() => setGuard(false)}
          onConfirm={() => {
            setGuard(false);
            onClose();
          }}
        />
      )}
    </Overlay>
  );
}

/* Capacity of the chosen day — warns, never blocks (Tech §2) */
function DayCapacity({ load, capacity, blocked }: { load: number; capacity: number; blocked: boolean }) {
  if (blocked) return <p className="ds-alert" data-tone="warning">Bu kun yopiq. Saqlasangiz ham buyurtma qoʻshiladi.</p>;
  const free = freeSlots(load, capacity);
  if (free === 0) return <p className="ds-alert" data-tone="warning">Bu kunda sigʻim toʻlgan ({load}/{capacity}). Saqlasangiz ham qoʻshiladi.</p>;
  const status = free === 1 && capacity > 1 ? "limited" : "has";
  return (
    <span className="ds-capmeter" data-status={status} style={{ marginTop: -8 }}>
      {capacity <= 6 && (
        <span aria-hidden>
          {Array.from({ length: capacity }, (_, i) => (
            <i key={i} data-used={i < load || undefined} />
          ))}
        </span>
      )}
      {free} joy boʻsh
    </span>
  );
}
