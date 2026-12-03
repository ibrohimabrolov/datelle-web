"use client";

import { useMemo, useState } from "react";
import { useApi, useToday } from "@/lib/api";
import { addDays, dayShort } from "@/lib/dates";
import { docMoney } from "@/lib/studio/clientDocs";

const fmtSum = (n: number) => docMoney(n, "uz");
import { nextPeriod, SUB_METHODS, type SubMethod, type Subscription } from "@/lib/studio/subscription";
import { PRICE_MONTH_UZS, PRICE_YEAR_UZS } from "@/components/studio/plan";
import { Badge, Card, Empty, ErrorNote, PageHead, Rows, SmallButton, Tabs, useMutation, type Tone } from "./kit";

/* Floreal studios and their subscription — manual billing (src/server/subscriptions.ts).
   Recording a payment extends coverage from the day after it ends and tells the owner in Telegram. */

type Row = {
  id: string; name: string; category: "dekor" | "floristika"; plan: "founding" | "standard"; createdAt: string;
  owner: { name: string | null; username: string | null }; members: number; orders: number; lastActivity: string | null;
  totalPaid: number; subscription: Subscription;
};
type Payment = {
  id: string; amount: number; periodFrom: string; periodTo: string; method: SubMethod; paidOn: string; note: string | null; createdAt: string; voidedAt: string | null;
};
type Filter = "all" | "trial" | "paid" | "soon" | "expired";

const soon = (s: Subscription) => s.daysLeft !== null && s.daysLeft >= 0 && s.daysLeft <= 7;

export function FlorealPage() {
  const list = useApi<{ studios: Row[] }>("/api/admin/floreal");
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const all = useMemo(() => list.data?.studios ?? [], [list.data]);
  const rows = useMemo(
    () =>
      all.filter((s) => {
        const st = s.subscription.state;
        const okF = filter === "all" || (filter === "soon" ? soon(s.subscription) : filter === "paid" ? st === "paid" || st === "comp" : st === filter);
        const needle = q.trim().toLowerCase();
        const okQ = !needle || s.name.toLowerCase().includes(needle) || (s.owner.username ?? "").toLowerCase().includes(needle.replace(/^@/, ""));
        return okF && okQ;
      }),
    [all, filter, q],
  );
  const count = (f: Filter) => all.filter((s) => (f === "soon" ? soon(s.subscription) : f === "paid" ? ["paid", "comp"].includes(s.subscription.state) : s.subscription.state === f)).length;
  const paying = all.filter((s) => s.subscription.state === "paid").length;

  return (
    <>
      <PageHead
        title="Floreal obuna"
        sub="Toʻlovni yozsangiz, muddat oʻzi uzayadi va egasiga Telegram'da xabar boradi. Hech narsa yopilmaydi — muddat tugasa, egasiga eslatma chiqadi."
      />
      {list.data && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Studiyalar" value={all.length} />
          <Stat label="Bepul oyda" value={count("trial")} />
          <Stat label="Toʻlagan" value={paying} hint={`Jami ${fmtSum(all.reduce((a, s) => a + s.totalPaid, 0))}`} />
          <Stat label="Muddati tugagan" value={count("expired")} tone={count("expired") ? "error" : undefined} />
        </div>
      )}
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "Hammasi", count: all.length },
            { value: "trial", label: "Bepul oy", count: count("trial") },
            { value: "paid", label: "Faol", count: count("paid") },
            { value: "soon", label: "7 kunda tugaydi", count: count("soon") },
            { value: "expired", label: "Tugagan", count: count("expired") },
          ]}
        />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Studiya yoki @username"
          aria-label="Studiya qidirish"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 t-body-s text-ink outline-none placeholder:text-ink-3 focus:border-brand lg:w-[260px]"
        />
      </div>
      {list.error ? (
        <ErrorNote error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <Rows n={5} />
      ) : rows.length === 0 ? (
        <Empty>{all.length ? "Studiya topilmadi" : "Hali studiya yoʻq"}</Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((s) => (
            <StudioRow key={s.id} s={s} onChanged={list.reload} />
          ))}
        </div>
      )}
    </>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: number; hint?: string; tone?: "error" }) {
  return (
    <Card className="p-4">
      <p className="t-cap text-ink-2">{label}</p>
      <p className={`mt-1 t-h3 ${tone === "error" ? "text-error" : "text-ink"}`}>{value}</p>
      {hint && <p className="mt-0.5 t-cap text-ink-3">{hint}</p>}
    </Card>
  );
}

export function subBadge(s: Subscription): { tone: Tone; label: string } {
  const d = s.daysLeft ?? 0;
  if (s.state === "comp") return { tone: "neutral", label: "Bepul (cheksiz)" };
  if (s.state === "expired") return { tone: "error", label: `Tugagan · ${-d} kun oldin` };
  const left = d === 0 ? "bugun tugaydi" : `${d} kun`;
  if (s.state === "trial") return { tone: d <= 7 ? "warning" : "info", label: `Bepul oy · ${left}` };
  return { tone: d <= 7 ? "warning" : "success", label: `Faol · ${left}` };
}

const ago = (iso: string | null, today: string | null) => {
  if (!iso || !today) return "faollik yoʻq";
  const d = Math.round((Date.parse(today) - Date.parse(iso.slice(0, 10))) / 86_400_000);
  return d <= 0 ? "bugun faol" : d === 1 ? "kecha faol" : `${d} kun oldin faol`;
};

function StudioRow({ s, onChanged }: { s: Row; onChanged: () => void }) {
  const today = useToday();
  const [open, setOpen] = useState(false);
  const b = subBadge(s.subscription);
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="t-body-sb text-ink">{s.name}</span>
            <Badge>{s.category === "floristika" ? "Florist" : "Dekor"}</Badge>
            <Badge tone={b.tone}>{b.label}</Badge>
          </div>
          <p className="mt-1 t-body-s text-ink-2">
            {s.owner.name ?? "Egasi yoʻq"}
            {s.owner.username && (
              <>
                {" · "}
                <a className="hover:text-brand" href={`https://t.me/${s.owner.username}`} target="_blank" rel="noreferrer">
                  @{s.owner.username}
                </a>
              </>
            )}
            {s.subscription.endsOn && ` · ${dayShort(s.subscription.endsOn)}gacha`}
          </p>
          <p className="mt-1 t-cap text-ink-3">
            {s.members} aʼzo · {s.orders} buyurtma · {ago(s.lastActivity, today)} · ochilgan {dayShort(s.createdAt.slice(0, 10))}
            {s.totalPaid > 0 && ` · toʻlangan ${fmtSum(s.totalPaid)}`}
          </p>
        </div>
        <SmallButton variant={open ? "ghost" : "primary"} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Yopish" : "Toʻlov yozish"}
        </SmallButton>
      </div>
      {open && <Detail id={s.id} onChanged={onChanged} />}
    </Card>
  );
}

function Detail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const detail = useApi<{ studio: Row; payments: Payment[] }>(`/api/admin/floreal/${id}`);
  const refresh = () => {
    detail.reload();
    onChanged();
  };
  if (detail.error) return <div className="mt-4"><ErrorNote error={detail.error} onRetry={detail.reload} /></div>;
  if (!detail.data) return <div className="mt-4 h-40 animate-pulse rounded-lg bg-surface-subtle" />;
  const { studio, payments } = detail.data;
  return (
    <div className="mt-4 grid gap-6 border-t border-line pt-4 lg:grid-cols-[1fr_1fr]">
      <PaymentForm studioId={id} sub={studio.subscription} onDone={refresh} />
      <div className="flex flex-col gap-6">
        <History studioId={id} payments={payments} onDone={refresh} />
        <TrialForm studioId={id} sub={studio.subscription} onDone={refresh} />
      </div>
    </div>
  );
}

const field = "h-10 w-full rounded-lg border border-line bg-surface px-3 t-body-s text-ink outline-none focus:border-brand";
const label = "mb-1.5 block t-cap-m text-ink-2";

function PaymentForm({ studioId, sub, onDone }: { studioId: string; sub: Subscription; onDone: () => void }) {
  const today = useToday();
  const m = useMutation();
  const [len, setLen] = useState<"1" | "12" | "days">("1");
  const [days, setDays] = useState(30);
  const [amount, setAmount] = useState(String(PRICE_MONTH_UZS));
  const [method, setMethod] = useState<SubMethod>("transfer");
  const [paidOn, setPaidOn] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState(true);
  if (!today) return null;
  const on = paidOn ?? today;
  const length = len === "days" ? { days } : { months: Number(len) };
  const period = nextPeriod(sub, length, today);
  const pick = (v: typeof len) => {
    setLen(v);
    setAmount(v === "1" ? String(PRICE_MONTH_UZS) : v === "12" ? String(PRICE_YEAR_UZS) : "0");
  };
  const sum = Number(amount.replace(/\D/g, "")) || 0;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        m.run("pay", `/api/admin/floreal/${studioId}/payments`, { amount: sum, ...length, method, paidOn: on, note: note.trim() || undefined, notify }, () => {
          setNote("");
          onDone();
        });
      }}
    >
      <p className="t-body-sb text-ink">Toʻlov yozish</p>
      <div>
        <span className={label} id="len-label">Davr</span>
        <div role="radiogroup" aria-labelledby="len-label" className="inline-flex gap-1 rounded-lg bg-surface-subtle p-1">
          {(
            [
              ["1", "1 oy"],
              ["12", "1 yil"],
              ["days", "Kun"],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={len === v}
              onClick={() => pick(v)}
              className={`h-8 rounded-md px-3 t-body-sm ${len === v ? "bg-surface text-ink shadow-[var(--shadow-01)]" : "text-ink-2 hover:text-ink"}`}
            >
              {l}
            </button>
          ))}
        </div>
        {len === "days" && (
          <input
            type="number"
            min={1}
            max={1095}
            value={days}
            onChange={(e) => setDays(Math.max(1, Math.min(1095, Number(e.target.value) || 1)))}
            aria-label="Kunlar soni"
            className={`${field} mt-2 w-32`}
          />
        )}
        <p className="mt-2 t-cap text-ink-2">
          {dayShort(period.from)} — {dayShort(period.to)}
          {sub.endsOn && sub.endsOn >= today ? " · hozirgi muddatdan keyin" : " · bugundan"}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className={label}>Summa, soʻm</span>
          <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d ]/g, ""))} className={field} required />
        </label>
        <label>
          <span className={label}>Usul</span>
          <select value={method} onChange={(e) => setMethod(e.target.value as SubMethod)} className={field}>
            {Object.entries(SUB_METHODS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={label}>Toʻlov sanasi</span>
          <input type="date" value={on} max={today} onChange={(e) => e.target.value && setPaidOn(e.target.value)} className={field} />
        </label>
        <label>
          <span className={label}>Izoh</span>
          <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Ixtiyoriy" className={field} />
        </label>
      </div>
      <label className="flex items-center gap-2 t-body-s text-ink">
        <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="size-4 accent-[var(--brand)]" />
        Egasiga Telegram’da xabar yuborish
      </label>
      {m.error && <p className="t-cap text-error" role="alert">{m.error}</p>}
      <div>
        <SmallButton type="submit" variant="primary" disabled={!!m.busy}>
          {m.busy ? "Saqlanmoqda…" : `${fmtSum(sum)} — yozish`}
        </SmallButton>
      </div>
    </form>
  );
}

function History({ studioId, payments, onDone }: { studioId: string; payments: Payment[]; onDone: () => void }) {
  const m = useMutation();
  return (
    <div>
      <p className="mb-3 t-body-sb text-ink">Toʻlovlar</p>
      {payments.length === 0 ? (
        <p className="t-body-s text-ink-2">Hali toʻlov yoʻq</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {payments.map((p) => (
            <li key={p.id} className={`flex items-center justify-between gap-3 py-2.5 ${p.voidedAt ? "opacity-50" : ""}`}>
              <div className="min-w-0">
                <p className={`t-body-sm text-ink ${p.voidedAt ? "line-through" : ""}`}>
                  {fmtSum(p.amount)} · {dayShort(p.periodFrom)} — {dayShort(p.periodTo)}
                </p>
                <p className="t-cap text-ink-3">
                  {SUB_METHODS[p.method]} · {dayShort(p.paidOn)}
                  {p.note && ` · ${p.note}`}
                  {p.voidedAt && " · bekor qilingan"}
                </p>
              </div>
              {!p.voidedAt && (
                <SmallButton
                  variant="ghost"
                  disabled={!!m.busy}
                  onClick={() => {
                    if (confirm(`${fmtSum(p.amount)} toʻlovini bekor qilasizmi? Muddat qayta hisoblanadi.`)) m.run(p.id, `/api/admin/floreal/${studioId}/payments/${p.id}/void`, {}, onDone);
                  }}
                >
                  Bekor qilish
                </SmallButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {m.error && <p className="mt-2 t-cap text-error" role="alert">{m.error}</p>}
    </div>
  );
}

function TrialForm({ studioId, sub, onDone }: { studioId: string; sub: Subscription; onDone: () => void }) {
  const today = useToday();
  const m = useMutation();
  const [date, setDate] = useState<string | null>(null);
  if (!today) return null;
  const value = date ?? sub.trialEndsAt ?? today;
  const save = (d: string) => m.run("trial", `/api/admin/floreal/${studioId}/trial`, { trialEndsAt: d }, onDone);
  const base = sub.trialEndsAt && sub.trialEndsAt >= today ? sub.trialEndsAt : today;
  return (
    <div>
      <p className="mb-1 t-body-sb text-ink">Bepul muddat</p>
      <p className="mb-3 t-cap text-ink-2">{sub.trialEndsAt ? `${dayShort(sub.trialEndsAt)}gacha` : "Belgilanmagan"} — demo yoki kechikkan toʻlov uchun uzaytiring.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input type="date" value={value} min={today} max={addDays(today, 365)} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Bepul muddat oxiri" className={`${field} w-auto`} />
        <SmallButton disabled={!!m.busy || value === sub.trialEndsAt} onClick={() => save(value)}>
          Saqlash
        </SmallButton>
        <SmallButton variant="ghost" disabled={!!m.busy} onClick={() => save(addDays(base, 7))}>
          +7 kun
        </SmallButton>
        <SmallButton variant="ghost" disabled={!!m.busy} onClick={() => save(addDays(base, 30))}>
          +30 kun
        </SmallButton>
      </div>
      {m.error && <p className="mt-2 t-cap text-error" role="alert">{m.error}</p>}
    </div>
  );
}
