import type { NextRequest } from "next/server";
import { assertSameOrigin, body, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { fixSchema, fixShortage, propShortage, shortageQuery } from "@/server/panel/props";
import { limit } from "@/server/ratelimit";

type Ctx = RouteContext<"/api/panel/props/[id]/shortage">;

export const GET = route<Ctx>(async (req: NextRequest, { params }) => {
  const ctx = await requireStudio(req);
  const { date } = shortageQuery.parse({ date: req.nextUrl.searchParams.get("date") });
  return json(await propShortage(ctx, (await params).id, date));
});

export const POST = route<Ctx>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:write:${ctx.user.id}`, 300, 3600);
  return json(await fixShortage(ctx, (await params).id, await body(req, fixSchema)));
});
