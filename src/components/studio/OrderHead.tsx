import { MONTHS, WD_FULL, weekdayIdx } from "@/lib/dates";
import { eventLabel } from "@/lib/studio/calendar";
import { STATUS_LABEL } from "@/lib/studio/orders";
import { cap1 } from "@/lib/text";
import type { OrderFull } from "./data";

const whenLabel = (iso: string) => `${cap1(MONTHS[Number(iso.slice(5, 7)) - 1])}, ${WD_FULL[weekdayIdx(iso)]}`;

/* Figma S5 day head: big date · "May, shanba" / "Toʻy · 250 mehmon" · status pill — top of every order layer */
export function OrderHead({ order }: { order: OrderFull }) {
  return (
    <div className="ds-dayhead">
      <b>{Number(order.date.slice(8, 10))}</b>
      <div>
        <span className="ds-h3">{whenLabel(order.date)}</span>
        <span className="ds-label ds-secondary">
          {eventLabel(order.eventType)}
          {order.guests ? ` · ${order.guests} mehmon` : ""}
        </span>
      </div>
      <span className="ds-status" data-status={order.status}>
        {STATUS_LABEL[order.status]}
      </span>
    </div>
  );
}
