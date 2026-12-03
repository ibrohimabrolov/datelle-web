import { RootDocument, rootMetadata, rootViewport } from "@/components/root/RootDocument";

/* Root layout for the Russian landing `/ru` — its own <html lang="ru"> */
export const metadata = rootMetadata;
export const viewport = rootViewport;

export default function RuRootLayout({ children }: { children: React.ReactNode }) {
  return <RootDocument lang="ru">{children}</RootDocument>;
}
