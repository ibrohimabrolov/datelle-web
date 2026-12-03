import type { ReactNode } from "react";
import { StudioIcon, type StudioIconName } from "./icons";

/* KPI tile (Xarajatlar, Rekvizit, Jamoa jadvali): icon + title, big value + unit, a tray below.
   Empty → muted value, an empty track and a hint instead of the tray content. */
export function KpiTile({ icon, title, value, unit, tone, empty, hint, children }: { icon: StudioIconName; title: string; value: ReactNode; unit: string; tone?: "due"; empty: boolean; hint: string; children: ReactNode }) {
  return (
    <article className="ds-ktile ds-xp-tile" data-empty={empty || undefined}>
      <div className="ds-tile-main">
        <h3>
          <StudioIcon name={icon} variant="Filled" size={16} />
          <span>{title}</span>
        </h3>
        <p className="ds-tile-val" data-tone={tone}>
          <b>{value}</b>
          <span>{unit}</span>
        </p>
      </div>
      <div className="ds-tile-tray">
        {empty ? (
          <>
            <span className="ds-track" aria-hidden />
            <p className="ds-body-sm ds-tertiary">{hint}</p>
          </>
        ) : (
          children
        )}
      </div>
    </article>
  );
}
