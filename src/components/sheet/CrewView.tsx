import { addDays, dayLabel, dayShort, todayISO } from "@/lib/dates";
import { eventLabel } from "@/lib/studio/calendar";
import { kindLabel } from "@/lib/studio/team";
import type { CrewSheet } from "@/server/crew";
import { StudioIcon } from "@/components/studio/icons";
import { CrewChecklist, CrewDone } from "./CrewParts";
import { SheetMessage } from "./Sheet";

/* Figma v1.1 · C1 "Tadbir kuni · ekipaj". Server-rendered; only the ticks and "Montaj tugadi" need JS. */
const when = (date: string, today: string) => {
  const rel = date === today ? "Bugun" : date === addDays(today, 1) ? "Ertaga" : date === addDays(today, -1) ? "Kecha" : null;
  return rel ? `${rel} · ${dayLabel(date)}` : dayLabel(date);
};
const initials = (n: string) =>
  n
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
const nicePhone = (p: string) => p.replace(/^(\+998)(\d{2})(\d{3})(\d{2})(\d{2})$/, "$1 $2 $3 $4 $5");

export function CrewView({ sheet: s, token }: { sheet: CrewSheet; token: string }) {
  const today = todayISO();
  const title = `${s.client} — ${eventLabel(s.eventType).toLowerCase()}`;
  if (s.state === "closed")
    return <SheetMessage icon="lock" title="Varaq yopilgan" text={`${s.studio} · ${dayShort(s.date)}. Tadbir oʻtgan yoki studiya havolani oʻchirgan. Savol boʻlsa, studiyaga yozing.`} />;

  const contact = s.contact ? `https://t.me/${s.contact}` : null;
  const map = s.venue ? `https://yandex.uz/maps/?text=${encodeURIComponent(s.venue)}` : null;
  return (
    <div className="sh-page">
      <main className="sh-body">
        <header className="sh-title" style={{ gap: "var(--ds-space-4)" }}>
          <span className="ds-caps sh-when">{when(s.date, today)}</span>
          <h1 className="ds-h1">{title}</h1>
          <p className="ds-body-sm">{[s.guests ? `${s.guests} mehmon` : null, s.code, s.studio].filter(Boolean).join(" · ")}</p>
        </header>

        <section className="sh-place" aria-label="Manzil">
          <div>
            <b>{s.venue ?? "Joy koʻrsatilmagan"}</b>
            <span>
              {s.client} · {nicePhone(s.phone)}
            </span>
          </div>
          <div className="sh-place-actions">
            {map && (
              <a href={map} target="_blank" rel="noreferrer">
                <StudioIcon name="map-pin" variant="Filled" />
                Xarita
              </a>
            )}
            <a href={`tel:${s.phone}`}>
              <StudioIcon name="phone" variant="Filled" />
              Mijoz
            </a>
            {contact && (
              <a href={contact} target="_blank" rel="noreferrer">
                <StudioIcon name="send" variant="Filled" />
                Studiya
              </a>
            )}
          </div>
        </section>

        {s.tasks.length > 0 && (
          <section className="sh-section" aria-labelledby="crew-times">
            <h2 id="crew-times" className="ds-caps">
              Vaqtlar
            </h2>
            <ol className="sh-timeline">
              {s.tasks.map((t) => (
                <li key={t.id}>
                  <time>{t.startsAt}</time>
                  <i aria-hidden />
                  <div>
                    <span>
                      {kindLabel(t.kind)}
                      {t.day !== s.date ? ` · ${dayShort(t.day)}` : ""}
                    </span>
                    {(() => {
                      const sub = [t.endsAt ? `${t.endsAt} gacha` : null, t.place !== s.venue ? t.place : null, t.crew.map((n) => n.split(" ")[0]).join(", ") || null, t.note].filter(Boolean);
                      return sub.length ? <small>{sub.join(" · ")}</small> : null;
                    })()}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        {s.lines.length > 0 && <CrewChecklist token={token} lines={s.lines} />}

        {s.notes && (
          <section className="sh-section" aria-labelledby="crew-note">
            <h2 id="crew-note" className="ds-caps">
              Izoh
            </h2>
            <p className="sh-notecard">{s.notes}</p>
          </section>
        )}

        {s.team.length > 0 && (
          <section className="sh-section" aria-labelledby="crew-team">
            <h2 id="crew-team" className="ds-caps">
              Jamoa · {s.team.length}
            </h2>
            <ul className="sh-team">
              {s.team.map((m) => {
                const body = (
                  <>
                    <span className="ds-avatar" aria-hidden>
                      {initials(m.name)}
                    </span>
                    <span>
                      <b>{m.name}</b>
                      <small>{m.role}</small>
                    </span>
                    {m.phone && <StudioIcon name="phone" variant="Filled" />}
                  </>
                );
                return <li key={m.name}>{m.phone ? <a href={`tel:${m.phone.replace(/[^\d+]/g, "")}`}>{body}</a> : <div>{body}</div>}</li>;
              })}
            </ul>
          </section>
        )}
      </main>
      <div className="sh-bar">
        <div>
          <CrewDone token={token} doneAt={s.doneAt} photos={contact} />
        </div>
      </div>
    </div>
  );
}
