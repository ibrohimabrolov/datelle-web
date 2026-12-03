import type { NextRequest } from "next/server";
import { assertSameOrigin, body, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { loseLead, lostSchema, reopenLead } from "@/server/panel/orders";
import { limit } from "@/server/ratelimit";

type Ctx = RouteContext<"/api/panel/orders/[id]/lost">;

/* POST { reason? } — Yoʻqotildi: the date is released and the client's offer link closes */
export const POST = route<Ctx>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:write:${ctx.user.id}`, 300, 3600);
  const { reason } = await body(req, lostSchema);
  return json(await loseLead(ctx, (await params).id, reason));
});

/* DELETE — reopen a lost lead */
export const DELETE = route<Ctx>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:write:${ctx.user.id}`, 300, 3600);
  return json(await reopenLead(ctx, (await params).id));
});
