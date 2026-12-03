import { RootDocument, rootMetadata, rootViewport } from "@/components/root/RootDocument";

/* Root layout for everything in Uzbek: landing `/`, panel, admin, privacy */
export const metadata = rootMetadata;
export const viewport = rootViewport;

export default function UzRootLayout({ children }: { children: React.ReactNode }) {
  return <RootDocument lang="uz">{children}</RootDocument>;
}
