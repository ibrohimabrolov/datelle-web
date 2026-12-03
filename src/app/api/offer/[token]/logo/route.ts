import type { NextRequest } from "next/server";
import { HttpError, route } from "@/server/http";
import { offerLogo } from "@/server/offer";

/* The studio logo on its offer page — readable only through a live offer link */
export const GET = route<RouteContext<"/api/offer/[token]/logo">>(async (_req: NextRequest, { params }) => {
  const f = await offerLogo((await params).token);
  if (!f) throw new HttpError(404, "not_found", "Topilmadi");
  return new Response(new Uint8Array(f.data), {
    headers: {
      "content-type": f.mime,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
      "content-disposition": "inline",
    },
  });
});
