import type { NextRequest } from "next/server";
import { assertSameOrigin, body, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { holdLead, holdSchema } from "@/server/panel/orders";
import { limit } from "@/server/ratelimit";

/* POST { days } — hold the lead's date for N days from now; 0 releases it */
export const POST = route<RouteContext<"/api/panel/orders/[id]/hold">>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:write:${ctx.user.id}`, 300, 3600);
  const { days } = await body(req, holdSchema);
  return json(await holdLead(ctx, (await params).id, days));
});
