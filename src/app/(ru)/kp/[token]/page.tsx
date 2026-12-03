import { OfferPage, offerMetadata, sheetViewport } from "@/components/sheet/OfferPage";

/* Client offer (ru) — коммерческое предложение. Public; the token is the key. */
export const metadata = offerMetadata("ru");
export const viewport = sheetViewport;
export const instant = false; // blocking render: real 404 / redirect, no empty shell

export default function Page({ params }: PageProps<"/kp/[token]">) {
  return <OfferPage params={params} lang="ru" />;
}
