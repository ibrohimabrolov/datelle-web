import type { Metadata } from "next";
import { connection } from "next/server";
import { CrewView } from "@/components/sheet/CrewView";
import { Sheet, SheetMessage, sheetViewport } from "@/components/sheet/Sheet";
import { loadCrew } from "@/server/crew";

/* Tadbir kuni varagʻi — opened by hired crew from the bot ("Varaqni ochish"). Public; the token is the key. */
export const metadata: Metadata = { title: "Ekipaj varagʻi", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const viewport = sheetViewport;
export const instant = false; // blocking render: no useful shell without the data

export default async function Page({ params }: PageProps<"/ekipaj/[token]">) {
  await connection(); // per request: live ticks, relative day ("Ertaga")
  const { token } = await params;
  const sheet = await loadCrew(token);
  return (
    <Sheet>
      {sheet ? <CrewView sheet={sheet} token={token} /> : <SheetMessage title="Varaq topilmadi" text="Havola notoʻgʻri koʻchirilgan boʻlishi mumkin. Studiyadan qayta soʻrang." />}
    </Sheet>
  );
}
