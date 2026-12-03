import type { Metadata } from "next";
import { BRAND } from "@/config/brand";
import { TextPage } from "@/components/content/TextPage";

export const metadata: Metadata = { title: "Maxfiylik siyosati", description: "Qanday maʼlumot yigʻamiz va undan qanday foydalanamiz.", alternates: { canonical: "/maxfiylik" } };

/* Factual description of what the product stores today (2026-12-03). Still a draft:
   a lawyer has to confirm the wording and the data-localisation question (audit #3). */
export default function PrivacyPage() {
  return (
    <TextPage
      eyebrow="Hujjat"
      title="Maxfiylik siyosati"
      note="Hujjat loyihasi · yurist tomonidan tasdiqlanadi"
      sections={[
        {
          h: "Qanday maʼlumot yigʻamiz",
          body: (
            <>
              <p>Studiya egasi va xodimlari Telegram orqali kiradi: Telegram ID, ism, username va profil rasmi olinadi. Parol saqlanmaydi.</p>
              <p>Studiya oʻz ishi uchun kiritadigan maʼlumotlar: studiya nomi va logotipi, mijozlar (ism, telefon, tadbir sanasi va joyi), buyurtma summalari, toʻlovlar, xarajatlar va chek rasmlari, rekvizit, ekipaj (ism, telefon, Telegram username).</p>
              <p>{BRAND.domain} sahifasida tashriflar statistikasi uchun Microsoft Clarity ishlaydi (sahifada harakatlar, qurilma turi).</p>
            </>
          ),
        },
        { h: "Nima uchun foydalanamiz", body: <p>Studiyaga xizmat koʻrsatish uchun: kalendar, buyurtmalar, qoldiq va eslatmalar, jamoaga vazifalar. Telegram bot faqat studiya aʼzolari va ulangan xodimlarga xabar yuboradi.</p> },
        { h: "Kimga beriladi", body: <p>Studiya maʼlumotlarini shu studiya aʼzolari koʻradi; {BRAND.name} jamoasi faqat obuna va texnik yordam uchun kiradi. Maʼlumotlar sotilmaydi va reklama uchun berilmaydi. Xizmat ishlashi uchun hosting, maʼlumotlar bazasi va Telegram xizmatlaridan foydalanamiz.</p> },
        {
          h: "Oʻchirish va savollar",
          body: (
            <p>
              Maʼlumotlaringizni koʻrish yoki oʻchirishni soʻrash uchun Telegram’da yozing:{" "}
              <a className="text-brand underline" href={BRAND.supportUrl}>@{BRAND.supportUsername}</a>.
            </p>
          ),
        },
      ]}
    />
  );
}
