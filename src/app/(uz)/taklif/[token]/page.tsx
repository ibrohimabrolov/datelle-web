import { OfferPage, offerMetadata, sheetViewport } from "@/components/sheet/OfferPage";

/* Client offer (uz). Public; the token is the key. */
export const metadata = offerMetadata("uz");
export const viewport = sheetViewport;
export const instant = false; // blocking render: real 404 / redirect, no empty shell

export default function Page({ params }: PageProps<"/taklif/[token]">) {
  return <OfferPage params={params} lang="uz" />;
}
