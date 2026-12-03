"use client";

import Link from "next/link";
import "@/components/root/fallback.css";

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="fb-page">
      <h1 className="fb-title">Nimadir notoʻgʻri ketdi</h1>
      <p className="fb-text">Sahifani qayta yuklab koʻring. Muammo takrorlansa, Telegram’da yozing.</p>
      <div className="fb-actions">
        <button type="button" onClick={reset} className="fb-primary">Qayta urinish</button>
        <Link href="/" className="fb-secondary">Bosh sahifa</Link>
      </div>
    </main>
  );
}
