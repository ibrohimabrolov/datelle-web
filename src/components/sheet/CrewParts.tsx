"use client";

import { useState } from "react";
import { Button } from "@/components/studio/Button";
import { StudioIcon } from "@/components/studio/icons";
import type { CrewLine } from "@/server/crew";

const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/* OLIB BORILADI — shared ticks: optimistic, rolled back if the server refuses */
export function CrewChecklist({ token, lines }: { token: string; lines: CrewLine[] }) {
  const [checked, setChecked] = useState(() => new Set(lines.filter((l) => l.checked).map((l) => l.key)));
  const [err, setErr] = useState(false);
  async function toggle(key: string, on: boolean) {
    const next = new Set(checked);
    if (on) next.add(key);
    else next.delete(key);
    setChecked(next);
    setErr(false);
    try {
      const r = await post(`/api/crew/${token}/check`, { key, on });
      if (!r.ok) throw new Error(String(r.status));
      setChecked(new Set(((await r.json()) as { checked: string[] }).checked)); // teammates' ticks too
    } catch {
      setChecked((s) => {
        const back = new Set(s);
        if (on) back.delete(key);
        else back.add(key);
        return back;
      });
      setErr(true);
    }
  }
  return (
    <section className="sh-section" aria-labelledby="crew-take">
      <h2 id="crew-take" className="ds-caps">
        {`Olib boriladi · ${checked.size} / ${lines.length}`}
      </h2>
      <ul className="sh-checks">
        {lines.map((l) => (
          <li key={l.key}>
            <label>
              <span className="ds-checkbox">
                <input type="checkbox" checked={checked.has(l.key)} onChange={(e) => void toggle(l.key, e.target.checked)} />
                <span aria-hidden>
                  <StudioIcon name="check" size={16} />
                </span>
              </span>
              <span>{l.title}</span>
              {l.note && <small>{l.note}</small>}
            </label>
          </li>
        ))}
      </ul>
      {err && (
        <p className="ds-alert" role="alert">
          Saqlab boʻlmadi. Internetni tekshiring.
        </p>
      )}
    </section>
  );
}

/* Bottom bar: "Montaj tugadi" once → the studio hears; photos go to the studio's Telegram */
export function CrewDone({ token, doneAt, photos }: { token: string; doneAt: string | null; photos: string | null }) {
  const [done, setDone] = useState(doneAt);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const time = done ? new Date(new Date(done).getTime() + 5 * 3_600_000).toISOString().slice(11, 16) : null;
  return (
    <>
      {err && (
        <p className="ds-alert" role="alert">
          Yuborib boʻlmadi. Qayta urinib koʻring.
        </p>
      )}
      {done ? (
        <p className="sh-donebar" role="status">
          <StudioIcon name="check-circle" variant="Filled" />
          Montaj tugadi · {time} · studiyaga xabar berildi
        </p>
      ) : (
        <Button
          size="l"
          block
          loading={busy}
          onClick={async () => {
            setBusy(true);
            setErr(false);
            try {
              const r = await post(`/api/crew/${token}/done`, {});
              if (!r.ok) throw new Error(String(r.status));
              setDone(((await r.json()) as { doneAt: string }).doneAt);
            } catch {
              setErr(true);
            } finally {
              setBusy(false);
            }
          }}
        >
          Montaj tugadi
        </Button>
      )}
      {photos && (
        <a className="ds-btn" data-style="secondary" data-size="l" data-block href={photos} target="_blank" rel="noreferrer">
          <StudioIcon name="camera" />
          <span>Rasmlarni studiyaga yuborish</span>
        </a>
      )}
    </>
  );
}
