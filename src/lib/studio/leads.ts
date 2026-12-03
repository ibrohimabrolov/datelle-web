/* Soʻrovlar (v1.1 · 12) — pure rules for leads, shared by the API, the panel and the tests.
   The stage is derived, never typed in: offer link → seen → accepted. Nothing for the team to keep in sync. */
import { diffDays } from "../dates";

export const INQUIRY_SOURCES = [
  { value: "telegram", label: "Telegram" },
  { value: "instagram", label: "Instagram" },
  { value: "tavsiya", label: "Tavsiya" },
  { value: "qongiroq", label: "Qoʻngʻiroq" },
  { value: "boshqa", label: "Boshqa" },
] as const;
export type InquirySource = (typeof INQUIRY_SOURCES)[number]["value"];
export const SOURCE_SLUGS = INQUIRY_SOURCES.map((s) => s.value) as [InquirySource, ...InquirySource[]];
export const sourceLabel = (v: string | null | undefined) => INQUIRY_SOURCES.find((s) => s.value === v)?.label ?? null;

export const HOLD_DAYS = [1, 3, 7] as const;
export const MAX_HOLD_DAYS = 14;
export const LOST_REASONS = ["Narx qimmat", "Sana band", "Boshqa studiyani tanladi", "Javob bermadi", "Tadbir bekor boʻldi"] as const;

export type LeadFacts = { createdAt: string; offerAt: string | null; viewedAt: string | null; acceptedAt: string | null; holdUntil: string | null };
export type Tone = "brand" | "warning" | "neutral";

/* Tashkent calendar day of an instant */
const tday = (iso: string) => new Date(new Date(iso).getTime() + 5 * 3_600_000).toISOString().slice(0, 10);
const agoDays = (iso: string, now: number) => diffDays(tday(new Date(now).toISOString()), tday(iso));
const ago = (iso: string, now: number) => {
  const d = agoDays(iso, now);
  return d <= 0 ? "bugun" : d === 1 ? "kecha" : `${d} kun`;
};

/* Bosqich column: Yangi → Taklif · 2 kun → Koʻrdi · bugun → Avans kutilmoqda. Warning tone = needs a nudge. */
export function leadStage(l: LeadFacts, now = Date.now()): { label: string; tone: Tone } {
  if (l.acceptedAt) return { label: "Avans kutilmoqda", tone: "brand" };
  if (l.viewedAt) return { label: `Koʻrdi · ${ago(l.viewedAt, now)}`, tone: agoDays(l.viewedAt, now) >= 3 ? "warning" : "brand" };
  if (l.offerAt) return { label: `Taklif · ${ago(l.offerAt, now)}`, tone: agoDays(l.offerAt, now) >= 3 ? "warning" : "brand" };
  return { label: "Yangi", tone: agoDays(l.createdAt, now) >= 2 ? "warning" : "brand" };
}

/* Hold line: "Ushlangan · 2 kun" (warning in the last 24 h), "Ushlash tugadi" once past */
export function holdState(holdUntil: string | null, now = Date.now()): { label: string; tone: Tone; active: boolean } | null {
  if (!holdUntil) return null;
  const ms = new Date(holdUntil).getTime() - now;
  if (ms <= 0) return { label: "Ushlash tugadi", tone: "neutral", active: false };
  const h = Math.ceil(ms / 3_600_000);
  return { label: h < 24 ? `Ushlangan · ${h} soat` : `Ushlangan · ${Math.round(h / 24)} kun`, tone: h < 24 ? "warning" : "brand", active: true };
}
