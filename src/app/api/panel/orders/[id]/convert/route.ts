import type { NextRequest } from "next/server";
import { assertSameOrigin, body, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { convertLead, convertSchema } from "@/server/panel/orders";
import { limit } from "@/server/ratelimit";

/* POST { amount, method, paidOn? } — "Avans olindi → buyurtma": the lead becomes an active order */
export const POST = route<RouteContext<"/api/panel/orders/[id]/convert">>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:write:${ctx.user.id}`, 300, 3600);
  return json(await convertLead(ctx, (await params).id, await body(req, convertSchema)));
});
