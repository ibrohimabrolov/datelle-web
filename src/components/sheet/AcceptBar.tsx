"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/studio/Button";

/* "Qabul qilaman" — one POST, then the server page re-renders in its accepted state */
export function AcceptBar({ token, accept, failed, ask }: { token: string; accept: string; failed: string; ask: { label: string; href: string } | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  return (
    <>
      {err && (
        <p className="ds-alert" role="alert">
          {failed}
        </p>
      )}
      <Button
        size="l"
        block
        loading={busy}
        onClick={async () => {
          setBusy(true);
          setErr(false);
          try {
            const res = await fetch(`/api/offer/${token}/accept`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
            // 409 = closed meanwhile: the refreshed page explains it
            if (!res.ok && res.status !== 409) throw new Error(String(res.status));
            router.refresh();
          } catch {
            setErr(true);
            setBusy(false);
          }
        }}
      >
        {accept}
      </Button>
      {ask && (
        <a className="ds-btn" data-style="secondary" data-size="l" data-block href={ask.href} target="_blank" rel="noreferrer">
          <span>{ask.label}</span>
        </a>
      )}
    </>
  );
}
