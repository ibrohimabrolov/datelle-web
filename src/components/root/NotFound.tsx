import Link from "next/link";
import "./fallback.css";

/* 404 body — used by app/global-not-found.tsx (unmatched URLs) and app/(uz)/not-found.tsx (notFound()) */
export function NotFoundPage() {
  return (
    <main className="fb-page">
      <span className="fb-code">404</span>
      <h1 className="fb-title">Bu sahifa yoʻq</h1>
      <p className="fb-text">Havola eskirgan yoki xato yozilgan.</p>
      <Link href="/" className="fb-primary">Bosh sahifa</Link>
    </main>
  );
}
