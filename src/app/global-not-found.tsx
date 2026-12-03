import type { Metadata } from "next";
import { inter } from "@/components/root/RootDocument";
import { NotFoundPage } from "@/components/root/NotFound";
import "@/components/root/base.css";

/* Unmatched URLs (next.config experimental.globalNotFound): the site has two root layouts,
   so this page renders its own document. */
export const metadata: Metadata = { title: "Sahifa topilmadi · Floreal", robots: { index: false } };

export default function GlobalNotFound() {
  return (
    <html lang="uz" className={inter.variable}>
      <body>
        <NotFoundPage />
      </body>
    </html>
  );
}
