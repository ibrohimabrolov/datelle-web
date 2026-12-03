import Link from "next/link";
import { Lockup } from "@/components/ui/Logo";
import { Container } from "@/components/ui/Primitives";
import { BRAND } from "@/config/brand";

/* Plain chrome for the few standalone pages (privacy) — logo back to the landing, nothing else */
export function SiteChrome({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="border-b border-line">
        <Container wide className="flex h-16 items-center">
          <Link href="/" aria-label={`${BRAND.name} — bosh sahifa`}>
            <Lockup height={28} />
          </Link>
        </Container>
      </header>
      <main className="min-h-[60vh]">{children}</main>
      <footer className="border-t border-line">
        <Container wide className="flex h-16 items-center t-body-sm text-ink-2">
          {BRAND.name} — dekor studiyalari va floristlar uchun
        </Container>
      </footer>
    </>
  );
}
