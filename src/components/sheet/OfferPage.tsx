import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import type { DocLang } from "@/lib/studio/clientDocs";
import { OFFER_COPY } from "@/lib/studio/offer";
import { isPreviewAgent, loadOffer } from "@/server/offer";
import { OfferMissing, OfferView } from "./OfferView";
import "@/studio/tokens.css";
import "@/app/(uz)/panel/studio.css";
import "./sheet.css";

/* Shared by /taklif/[token] (uz) and /kp/[token] (ru). The page speaks the link's language whichever
   path it was opened under (the studio may switch it after sending); `lang` on the wrapper keeps screen
   readers right. Everything is server-rendered — the client's phone needs no JS to read the offer. */

export const offerMetadata = (lang: DocLang): Metadata => ({
  title: OFFER_COPY[lang].pageTitle,
  robots: { index: false, follow: false },
  referrer: "no-referrer", // the token is in the URL — never leak it to the t.me link
});
export const sheetViewport: Viewport = { themeColor: "#ffffff", viewportFit: "cover" };

/* Blocking on purpose (pages set `instant = false`): there's no useful shell without the data. */
export async function OfferPage({ params, lang }: { params: Promise<{ token: string }>; lang: DocLang }) {
  await connection(); // per-request only: counts a view, reads live data
  const { token } = await params;
  const ua = (await headers()).get("user-agent");
  const offer = await loadOffer(token, { countView: !isPreviewAgent(ua) });
  return (
    <div className="studio" data-theme="light" lang={offer?.lang ?? lang}>
      {offer ? <OfferView offer={offer} token={token} /> : <OfferMissing lang={lang} />}
    </div>
  );
}
