/* Client offer (taklif) — the public page the studio sends instead of a PDF: what's included,
   the price, the avans, one button to accept. Uzbek and Russian, like the smeta.
   Pure; used by the server page, the panel and the unit tests. */
import { MONTHS, WD_FULL, weekdayIdx } from "../dates";
import { docMoney, type DocLang } from "./clientDocs";

export const OFFER_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
/* uz → /taklif/…, ru → /kp/… (коммерческое предложение): each under its own <html lang> */
export const offerPath = (lang: DocLang, token: string) => (lang === "ru" ? `/kp/${token}` : `/taklif/${token}`);
/* the crew's day-of sheet — Uzbek only: it's for the studio's own people */
export const crewPath = (token: string) => `/ekipaj/${token}`;

export type OfferItem = { title: string; detail: string | null; qty: number; unitPrice: number };
export const lineTotal = (i: Pick<OfferItem, "qty" | "unitPrice">) => i.qty * i.unitPrice;
export const itemsTotal = (items: Pick<OfferItem, "qty" | "unitPrice">[]) => items.reduce((s, i) => s + lineTotal(i), 0);

const MONTHS_RU_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const WD_RU = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];
const num = (n: number) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");

/* "23-may, shanba" / "23 мая, суббота" */
export const offerDay = (iso: string, lang: DocLang) => {
  const d = Number(iso.slice(8, 10));
  const m = Number(iso.slice(5, 7)) - 1;
  return lang === "ru" ? `${d} ${MONTHS_RU_GEN[m]}, ${WD_RU[weekdayIdx(iso)]}` : `${d}-${MONTHS[m]}, ${WD_FULL[weekdayIdx(iso)]}`;
};

/* Under the line title: the studio's own detail if given ("25 ta stol"), otherwise the count */
export function itemSubtitle(i: OfferItem, lang: DocLang) {
  if (i.detail) return i.qty > 1 ? `${i.detail} · ${i.qty} × ${num(i.unitPrice)}` : i.detail;
  if (i.qty > 1) return `${i.qty} × ${num(i.unitPrice)}`;
  return lang === "ru" ? "1 шт." : "1 dona";
}

const TITLE: Record<DocLang, Record<string, string>> = {
  uz: {
    toy: "Toʻyingiz uchun taklif",
    "qiz-uzatar": "Qiz uzatar uchun taklif",
    "tugilgan-kun": "Tugʻilgan kun uchun taklif",
    yubiley: "Yubileyingiz uchun taklif",
    korporativ: "Korporativ uchun taklif",
    "beshik-toy": "Beshik toʻy uchun taklif",
    boshqa: "Tadbiringiz uchun taklif",
  },
  ru: {
    toy: "Предложение на свадьбу",
    "qiz-uzatar": "Предложение на кыз узатар",
    "tugilgan-kun": "Предложение на день рождения",
    yubiley: "Предложение на юбилей",
    korporativ: "Предложение на корпоратив",
    "beshik-toy": "Предложение на бешик-той",
    boshqa: "Предложение на мероприятие",
  },
};

const firstName = (full: string) => full.trim().split(/\s+/)[0] || full.trim();

export const OFFER_COPY = {
  uz: {
    title: (ev: string) => TITLE.uz[ev] ?? TITLE.uz.boshqa,
    lead: (client: string) => `${firstName(client)}, quyida nimalar kirishi va narxi. Savolingiz boʻlsa — pastdagi tugma.`,
    date: "Sana",
    venue: "Joy",
    guests: "Mehmonlar",
    included: "Nima kiradi",
    decor: "Dekor va bezatish",
    total: "Jami",
    deposit: (amount: number) => `Sanani band qilish uchun avans — ${docMoney(amount, "uz")}. Qolgani tadbir kunigacha.`,
    accept: "Qabul qilaman",
    ask: "Savol berish",
    accepted: "Taklif qabul qilindi",
    acceptedNext: (studio: string, day: string, deposit: boolean) =>
      deposit ? `${studio} sizga avans uchun yozadi. Avans tushgach, ${day} siz uchun band boʻladi.` : `${studio} tez orada siz bilan bogʻlanadi.`,
    depositRow: "Avans",
    closed: "Bu taklif endi amal qilmaydi",
    closedNext: "Savolingiz boʻlsa, studiyaga yozing.",
    missing: "Taklif topilmadi",
    missingNext: "Havola notoʻgʻri koʻchirilgan boʻlishi mumkin. Studiyadan uni qayta yuborishni soʻrang.",
    failed: "Yuborib boʻlmadi. Internetni tekshirib, qayta urinib koʻring.",
    footer: "Floreal orqali tayyorlandi",
    pageTitle: "Taklif",
  },
  ru: {
    title: (ev: string) => TITLE.ru[ev] ?? TITLE.ru.boshqa,
    lead: (client: string) => `${firstName(client)}, ниже — что входит и сколько стоит. Если есть вопросы — кнопка внизу.`,
    date: "Дата",
    venue: "Место",
    guests: "Гости",
    included: "Что входит",
    decor: "Декор и оформление",
    total: "Итого",
    deposit: (amount: number) => `Чтобы забронировать дату — аванс ${docMoney(amount, "ru")}. Остальное — до дня мероприятия.`,
    accept: "Принимаю",
    ask: "Задать вопрос",
    accepted: "Предложение принято",
    acceptedNext: (studio: string, day: string, deposit: boolean) =>
      deposit ? `${studio} напишет вам по авансу. После аванса ${day} закрепляется за вами.` : `${studio} скоро свяжется с вами.`,
    depositRow: "Аванс",
    closed: "Это предложение больше не действует",
    closedNext: "Если есть вопросы, напишите студии.",
    missing: "Предложение не найдено",
    missingNext: "Возможно, ссылка скопирована не полностью. Попросите студию отправить её ещё раз.",
    failed: "Не удалось отправить. Проверьте интернет и попробуйте ещё раз.",
    footer: "Подготовлено в Floreal",
    pageTitle: "Предложение",
  },
} as const;

/* The message the studio sends with the link — from its own Telegram, so it reads like the studio */
export function offerMessage(o: { client: string; date: string; eventType: string; studio: string; url: string }, lang: DocLang) {
  const name = firstName(o.client);
  const day = offerDay(o.date, lang).replace(/, .*$/, "");
  return lang === "ru"
    ? [`Здравствуйте, ${name}!`, `Наше предложение на ${day} — что входит и сколько стоит:`, o.url, "", `С уважением, ${o.studio}`].join("\n")
    : [`Assalomu alaykum, ${name}!`, `${day} kungi tadbiringiz uchun taklifimiz — nima kiradi va narxi:`, o.url, "", `Hurmat bilan, ${o.studio}`].join("\n");
}
