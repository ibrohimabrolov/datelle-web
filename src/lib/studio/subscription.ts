import { addDays, diffDays, todayISO } from "@/lib/dates";

/* Subscription state — pure, shared by the panel, admin and the daily cron.
   Coverage = the later of the free trial and the last paid day. Nothing is ever locked:
   "expired" only changes what the owner is told. */
export type SubState = "trial" | "paid" | "expired" | "comp";
export type Subscription = {
  state: SubState;
  trialEndsAt: string | null;
  paidUntil: string | null;
  endsOn: string | null; // last covered day; null = comp (no end)
  daysLeft: number | null; // endsOn − today; negative once expired
  everPaid: boolean;
};

export function deriveSubscription(trialEndsAt: string | null, paidUntil: string | null, today = todayISO()): Subscription {
  const trial = trialEndsAt?.slice(0, 10) ?? null;
  const paid = paidUntil?.slice(0, 10) ?? null;
  // No trial date and never paid = a studio set up by hand (our own demos) — free with no end
  if (!trial && !paid) return { state: "comp", trialEndsAt: null, paidUntil: null, endsOn: null, daysLeft: null, everPaid: false };
  const endsOn = [trial, paid].filter(Boolean).sort().at(-1)!;
  const state: SubState = paid && paid >= today ? "paid" : trial && trial >= today ? "trial" : "expired";
  return { state, trialEndsAt: trial, paidUntil: paid, endsOn, daysLeft: diffDays(endsOn, today), everPaid: !!paid };
}

/* Same day-of-month n months later, clamped to the month's last day (31-yan + 1 oy = 28/29-fev) */
export function addMonthsISO(iso: string, n: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/* A new payment starts the day after current coverage (or today if it already lapsed),
   so paying early never loses trial or paid days. */
export function nextPeriod(sub: Pick<Subscription, "endsOn">, length: { months: number } | { days: number }, today = todayISO()) {
  const from = sub.endsOn && sub.endsOn >= today ? addDays(sub.endsOn, 1) : today;
  const to = "months" in length ? addDays(addMonthsISO(from, length.months), -1) : addDays(from, length.days - 1);
  return { from, to };
}

export const SUB_METHODS = { transfer: "Oʻtkazma", card: "Karta", cash: "Naqd", payme: "Payme", click: "Click" } as const;
export type SubMethod = keyof typeof SUB_METHODS;
