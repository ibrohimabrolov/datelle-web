import type { NextRequest } from "next/server";
import { assertSameOrigin, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { createStaffLink, unlinkStaff } from "@/server/panel/staffBot";
import { limit } from "@/server/ratelimit";

type Ctx = RouteContext<"/api/panel/schedule/staff/[id]/link">;

/* t.me/<bot>?start=staff_<token> — the crew member opens it once to get tasks in Telegram */
export const POST = route<Ctx>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:write:${ctx.user.id}`, 300, 3600);
  return json(await createStaffLink(ctx, (await params).id), { status: 201 });
});

export const DELETE = route<Ctx>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  return json(await unlinkStaff(ctx, (await params).id));
});
