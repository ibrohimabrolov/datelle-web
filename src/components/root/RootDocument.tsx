import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { BRAND } from "@/config/brand";
import { SITE_URL } from "@/config/site";
import "./base.css";

/* The site has two root layouts — app/(uz) and app/(ru) — so the server HTML carries the right
   <html lang> (crawlers and screen readers that don't run JS). Both render this document. */

export const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "latin-ext", "cyrillic"],
  display: "swap",
});

export const rootMetadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${BRAND.name} — dekor studiyalari va floristlar uchun CRM`,
    template: `%s · ${BRAND.name}`,
  },
  description: "Dekor studiyalari va floristlar uchun CRM: bron kalendari, buyurtmalar, avans va qoldiq, jamoa. Telegram'da ishlaydi.",
  applicationName: BRAND.name,
  openGraph: { type: "website", siteName: BRAND.name, locale: "uz_UZ" },
  twitter: { card: "summary_large_image" },
  /* Search Console / Yandex Webmaster ownership for floreal.uz. These tokens are public by
     design (they ship in every page's HTML); env vars override them if the property changes. */
  verification: {
    google: process.env.GOOGLE_SITE_VERIFICATION || "umz3CW6MWaunZEbADHr_L6R4iewwxcoMCACIRuR4pfs",
    yandex: process.env.YANDEX_VERIFICATION || "ee43971a34a0b6c3",
  },
};

export const rootViewport = { themeColor: "#1e5a45" };

export function RootDocument({ lang, children }: { lang: "uz" | "ru"; children: React.ReactNode }) {
  return (
    <html lang={lang} className={inter.variable} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
