import type { NextRequest } from "next/server";
import { assertSameOrigin, body, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { ensureOffer, offerSchema, revokeOffer } from "@/server/panel/smeta";
import { limit } from "@/server/ratelimit";

type Ctx = RouteContext<"/api/panel/orders/[id]/offer">;

/* POST { lang } — the client offer link (made once, reused; the language can be switched) */
export const POST = route<Ctx>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:write:${ctx.user.id}`, 300, 3600);
  const { lang } = await body(req, offerSchema);
  return json(await ensureOffer(ctx, (await params).id, lang));
});

/* DELETE — the link stops working; a new one can be made later */
export const DELETE = route<Ctx>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:write:${ctx.user.id}`, 300, 3600);
  return json(await revokeOffer(ctx, (await params).id));
});
