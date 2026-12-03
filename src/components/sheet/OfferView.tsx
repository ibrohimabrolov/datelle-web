import { docEvent, docMoney } from "@/lib/studio/clientDocs";
import { itemSubtitle, lineTotal, OFFER_COPY, offerDay } from "@/lib/studio/offer";
import type { PublicOffer } from "@/server/offer";
import { StudioIcon } from "@/components/studio/icons";
import { AcceptBar } from "./AcceptBar";

/* Figma v1.1 · A2 (offer) / A3 (accepted). Server-rendered: readable before any JS arrives. */
const KIND = { uz: { dekor: "Dekor studiyasi", floristika: "Floristika studiyasi" }, ru: { dekor: "Студия декора", floristika: "Флористическая студия" } } as const;
const num = (n: number) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");

export function OfferView({ offer: o, token }: { offer: PublicOffer; token: string }) {
  const t = OFFER_COPY[o.lang];
  const ask = o.contact ? { label: t.ask, href: `https://t.me/${o.contact}` } : null;
  const day = offerDay(o.date, o.lang);

  const header = (
    <header className="sh-studio">
      {/* eslint-disable-next-line @next/next/no-img-element -- token-gated logo or the static default */}
      <img className="ds-avatar" src={o.studio.hasLogo ? `/api/offer/${token}/logo` : "/studio/3d/guldasta.webp"} alt="" width={40} height={40} />
      <div>
        <b>{o.studio.name}</b>
        <span className="ds-body-sm ds-secondary">{KIND[o.lang][o.studio.category]}</span>
      </div>
    </header>
  );

  if (o.state !== "open") {
    const accepted = o.state === "accepted";
    return (
      <div className="sh-page">
        <main className="sh-body">
          {header}
          <div className="sh-done">
            <span className="sh-mark" data-tone={accepted ? undefined : "muted"} aria-hidden>
              <StudioIcon name={accepted ? "check" : "cross"} size={44} />
            </span>
            <h1 className="ds-h1">{accepted ? t.accepted : t.closed}</h1>
            <p className="ds-body">{accepted ? t.acceptedNext(o.studio.name, day.replace(/, .*$/, ""), !!o.deposit) : t.closedNext}</p>
          </div>
          {accepted && (
            <dl className="sh-facts">
              <div>
                <dt>{t.date}</dt>
                <dd>{day}</dd>
              </div>
              <div>
                <dt>{t.total}</dt>
                <dd>{docMoney(o.total, o.lang)}</dd>
              </div>
              {!!o.deposit && (
                <div>
                  <dt>{t.depositRow}</dt>
                  <dd>{docMoney(o.deposit, o.lang)}</dd>
                </div>
              )}
            </dl>
          )}
          <p className="sh-foot">{t.footer}</p>
        </main>
        {ask && (
          <div className="sh-bar">
            <div>
              <a className="ds-btn" data-style="secondary" data-size="l" data-block href={ask.href} target="_blank" rel="noreferrer">
                <span>{ask.label}</span>
              </a>
            </div>
          </div>
        )}
      </div>
    );
  }

  const lines = o.items.length ? o.items : null;
  return (
    <div className="sh-page">
      <main className="sh-body">
        {header}
        <div className="sh-title">
          <h1 className="ds-h1">{t.title(o.eventType)}</h1>
          <p className="ds-body">{t.lead(o.client)}</p>
        </div>
        <dl className="sh-facts">
          <div>
            <dt>{t.date}</dt>
            <dd>{day}</dd>
          </div>
          {o.venue && (
            <div>
              <dt>{t.venue}</dt>
              <dd>{o.venue}</dd>
            </div>
          )}
          {o.guests && (
            <div>
              <dt>{t.guests}</dt>
              <dd>{o.guests}</dd>
            </div>
          )}
        </dl>
        <section className="sh-section" aria-labelledby="inc">
          <h2 id="inc" className="ds-caps">
            {t.included}
            {lines ? ` · ${lines.length}` : ""}
          </h2>
          {lines ? (
            lines.map((i, k) => (
              <div className="sh-line" key={k}>
                <div>
                  <span>{i.title}</span>
                  <span>{itemSubtitle(i, o.lang)}</span>
                </div>
                <b>{num(lineTotal(i))}</b>
              </div>
            ))
          ) : (
            <div className="sh-line">
              <div>
                <span>{docEvent(o.eventType, o.lang)}</span>
                <span>{t.decor}</span>
              </div>
              <b>{num(o.total)}</b>
            </div>
          )}
        </section>
        <section className="sh-total" aria-label={t.total}>
          <span className="ds-caps">{t.total}</span>
          <p className="sh-sum">
            <b>{num(o.total)}</b>
            <span>{o.lang === "ru" ? "сум" : "soʻm"}</span>
          </p>
          {!!o.deposit && <p className="ds-body">{t.deposit(o.deposit)}</p>}
        </section>
        <p className="sh-foot">{t.footer}</p>
      </main>
      <div className="sh-bar">
        <div>
          <AcceptBar token={token} accept={t.accept} failed={t.failed} ask={ask} />
        </div>
      </div>
    </div>
  );
}

/* Unknown or mistyped token — same calm page as a closed offer, without studio details */
export function OfferMissing({ lang }: { lang: "uz" | "ru" }) {
  const t = OFFER_COPY[lang];
  return (
    <div className="sh-page">
      <main className="sh-body">
        <div className="sh-done">
          <span className="sh-mark" data-tone="muted" aria-hidden>
            <StudioIcon name="cross" size={44} />
          </span>
          <h1 className="ds-h1">{t.missing}</h1>
          <p className="ds-body">{t.missingNext}</p>
        </div>
        <p className="sh-foot">{t.footer}</p>
      </main>
    </div>
  );
}
