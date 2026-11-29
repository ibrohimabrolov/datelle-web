import type { NextRequest } from "next/server";
import { assertSameOrigin, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { remindTask } from "@/server/panel/schedule";
import { limit } from "@/server/ratelimit";

export const POST = route<RouteContext<"/api/panel/schedule/tasks/[id]/remind">>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:remind:${ctx.user.id}`, 60, 3600);
  return json(await remindTask(ctx, (await params).id));
});
