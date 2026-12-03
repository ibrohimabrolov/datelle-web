import type { NextRequest } from "next/server";
import { assertSameOrigin, body, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { addItem, itemSchema } from "@/server/panel/smeta";
import { limit } from "@/server/ratelimit";

/* POST { title, detail?, qty, unitPrice } — a smeta line; the order total follows the lines */
export const POST = route<RouteContext<"/api/panel/orders/[id]/items">>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:write:${ctx.user.id}`, 300, 3600);
  return json(await addItem(ctx, (await params).id, await body(req, itemSchema)));
});
