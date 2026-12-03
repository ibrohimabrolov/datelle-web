import type { Viewport } from "next";
import type { ReactNode } from "react";
import { StudioIcon, type StudioIconName } from "@/components/studio/icons";
import "@/studio/tokens.css";
import "@/app/(uz)/panel/studio.css";
import "./sheet.css";

/* Frame for the public one-page sheets (client offer, crew day-of sheet): studio tokens, light theme,
   the language of the content on the wrapper. */
export const sheetViewport: Viewport = { themeColor: "#ffffff", viewportFit: "cover" };

export function Sheet({ lang = "uz", children }: { lang?: "uz" | "ru"; children: ReactNode }) {
  return (
    <div className="studio" data-theme="light" lang={lang}>
      {children}
    </div>
  );
}

/* A calm full-page message: closed, not found */
export function SheetMessage({ icon = "cross", title, text, footer }: { icon?: StudioIconName; title: string; text: string; footer?: string }) {
  return (
    <div className="sh-page">
      <main className="sh-body">
        <div className="sh-done">
          <span className="sh-mark" data-tone="muted" aria-hidden>
            <StudioIcon name={icon} variant={icon === "lock" ? "Filled" : "Line"} size={icon === "lock" ? 40 : 44} />
          </span>
          <h1 className="ds-h1">{title}</h1>
          <p className="ds-body">{text}</p>
        </div>
        {footer && <p className="sh-foot">{footer}</p>}
      </main>
    </div>
  );
}
