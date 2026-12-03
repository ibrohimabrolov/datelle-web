import { SiteChrome } from "@/components/content/SiteChrome";
import "@/components/content/legacy.css";

export default function SiteLayout({ children }: LayoutProps<"/">) {
  return <SiteChrome>{children}</SiteChrome>;
}
