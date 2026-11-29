"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { dayLabel, dayShort } from "@/lib/dates";
import { eventLabel, eventTone } from "@/lib/studio/calendar";
import { categoryLabel, LOW_MARGIN, marginPct, sharePct, type ExpenseCategory } from "@/lib/studio/expenses";
import { groupThousands, methodLabel } from "@/lib/studio/orders";
import { Button } from "./Button";
import type { Expense } from "./ExpenseForm";
import { Menu } from "./Modal";
import { Overlay } from "./Overlay";

type Data = {
  order: { id: string; client: string; venue: string | null; date: string; eventType: string; total: number; paid: number; balance: number; status: string };
  payments: { id: string; amount: number; paidOn: string; method: string }[];
  expenses: Expense[];
  totals: { revenue: number; expense: number; profit: number };
};

const CAT_ORDER: ExpenseCategory[] = ["gullar", "ish_haqi", "ijara", "transport", "boshqa"];
const money = (n: number) => (n < 0 ? `−${groupThousands(-n)}` : groupThousands(n));

/* Figma S9 · Tadbir foydasi (side panel 480, 500:11191): pill · client · venue/date → profit card
   (margin, expense/profit split) → Tushum (payments + what is still due) → Xarajatlar by category
   → Buyurtmani ochish / Xarajat qoʻshish. */
export function EventProfitPanel({ orderId, onClose, onOpenOrder, onAddExpense, onOpenExpense }: { orderId: string; onClose(): void; onOpenOrder(id: string): void; onAddExpense(orderId: string): void; onOpenExpense(id: string): void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api<Data>(`/api/panel/expenses/event/${orderId}`)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : "Yuklab boʻlmadi"));
    return () => {
      alive = false;
    };
  }, [orderId]);

  const groups = data
    ? CAT_ORDER.map((c) => ({ category: c, items: data.expenses.filter((e) => e.category === c) }))
        .filter((g) => g.items.length)
        .map((g) => ({ ...g, sum: g.items.reduce((s, e) => s + e.amount, 0) }))
        .sort((a, b) => b.sum - a.sum)
    : [];

  return (
    <Overlay
      title="Tadbir foydasi"
      onClose={onClose}
      actions={
        data ? (
          <Menu
            label="Amallar"
            items={[
              { label: "Buyurtmani ochish", onSelect: () => onOpenOrder(orderId) },
              { label: "Xarajat qoʻshish", onSelect: () => onAddExpense(orderId) },
            ]}
          />
        ) : undefined
      }
    >
      {error ? (
        <div className="ds-stack" role="alert">
          <p className="ds-body-strong">Tadbirni ochib boʻlmadi</p>
          <p className="ds-body ds-secondary">{error}</p>
        </div>
      ) : !data ? (
        <div className="ds-stack" aria-busy>
          <span className="ds-skeleton" style={{ height: 24, width: 64 }} />
          <span className="ds-skeleton" style={{ height: 36, width: 240 }} />
          <span className="ds-skeleton" style={{ height: 140, borderRadius: "var(--ds-radius-xl)" }} />
          <span className="ds-skeleton" style={{ height: 200, borderRadius: "var(--ds-radius-lg)" }} />
        </div>
      ) : (
        <Body data={data} groups={groups} onOpenExpense={onOpenExpense} />
      )}
      {data && (
        <div className="ds-sticky-foot">
          <div className="ds-two">
            <Button variant="secondary" size="l" onClick={() => onOpenOrder(orderId)}>
              Buyurtmani ochish
            </Button>
            <Button size="l" onClick={() => onAddExpense(orderId)} data-autofocus>
              Xarajat qoʻshish
            </Button>
          </div>
        </div>
      )}
    </Overlay>
  );
}

function Body({ data, groups, onOpenExpense }: { data: Data; groups: { category: ExpenseCategory; items: Expense[]; sum: number }[]; onOpenExpense(id: string): void }) {
  const { order, payments, totals } = data;
  const m = marginPct(totals.revenue, totals.expense);
  const low = m !== null && m < LOW_MARGIN;
  const expShare = totals.revenue > 0 ? Math.min(100, sharePct(totals.expense, totals.revenue)) : totals.expense > 0 ? 100 : 0;
  const profitShare = Math.max(0, 100 - expShare);
  return (
    <>
      <div className="ds-xp-dhead">
        <span className="ds-xp-pill ds-rk-evpill" data-tone={eventTone(order.eventType)}>
          {eventLabel(order.eventType)}
        </span>
        <p className="ds-h1">{order.client}</p>
        <p className="ds-body ds-secondary">{[order.venue, dayLabel(order.date)].filter(Boolean).join(" · ")}</p>
      </div>

      <section className="ds-ep-card" aria-label="Sof foyda">
        <span className="ds-caps ds-ep-k">Sof foyda</span>
        <div className="ds-ep-val">
          <span data-low={totals.profit < 0 || low || undefined}>{money(totals.profit)} soʻm</span>
          {m !== null && (
            <span className="ds-tag" data-tone={low ? "due" : "brand"}>
              marja {m}%
            </span>
          )}
        </div>
        <span className="ds-ep-split" aria-hidden>
          {expShare > 0 && <i data-k="exp" style={{ flexGrow: expShare }} />}
          {profitShare > 0 && <i data-k="profit" style={{ flexGrow: profitShare }} />}
        </span>
        <span className="ds-xp-legend">
          <span data-k="exp">Xarajat {expShare}%</span>
          <span data-k="profit">Foyda {profitShare}%</span>
        </span>
      </section>

      <section className="ds-ep-sec" aria-labelledby="ep-in">
        <h3 className="ds-ep-head">
          <span id="ep-in" className="ds-caps">
            Tushum
          </span>
          <b>{groupThousands(totals.revenue)}</b>
        </h3>
        <ul className="ds-ep-list">
          {payments.map((p, i) => (
            <li key={p.id} data-k="in">
              <span>
                <b>{i === 0 ? "Avans" : order.balance === 0 && i === payments.length - 1 ? "Qoldiq" : "Toʻlov"}</b>
                <small>
                  {dayShort(p.paidOn)} · {methodLabel(p.method).toLowerCase()}
                </small>
              </span>
              <b>{groupThousands(p.amount)}</b>
            </li>
          ))}
          {order.balance > 0 && (
            <li data-k="due">
              <span>
                <b>Qoldiq</b>
                <small>kutilmoqda</small>
              </span>
              <b>{groupThousands(order.balance)}</b>
            </li>
          )}
        </ul>
      </section>

      <section className="ds-ep-sec" aria-labelledby="ep-out">
        <h3 className="ds-ep-head">
          <span id="ep-out" className="ds-caps">
            Xarajatlar · {data.expenses.length} ta
          </span>
          <b>{groupThousands(totals.expense)}</b>
        </h3>
        {groups.length ? (
          <ul className="ds-ep-list">
            {groups.map((g) => (
              <li key={g.category} data-cat={g.category}>
                {g.items.length === 1 ? (
                  <button type="button" onClick={() => onOpenExpense(g.items[0].id)}>
                    <b>{categoryLabel(g.category)}</b>
                    <small>{g.items[0].title}</small>
                  </button>
                ) : (
                  <span>
                    <b>{categoryLabel(g.category)}</b>
                    <small>{g.items.length} ta yozuv · {g.items.map((e) => e.title).slice(0, 2).join(", ")}{g.items.length > 2 ? "…" : ""}</small>
                  </span>
                )}
                <b>{groupThousands(g.sum)}</b>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ds-body ds-secondary">Bu tadbirga xarajat bogʻlanmagan. Gullar, ish haqi, transport — «Xarajat qoʻshish» bilan yozing, foyda oʻzi hisoblanadi.</p>
        )}
      </section>
    </>
  );
}
