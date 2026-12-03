import type { NextRequest } from "next/server";
import { assertSameOrigin, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { revokeInvite } from "@/server/panel/team";
import { UUID_RE } from "@/server/ids";


export const DELETE = route<RouteContext<"/api/panel/invites/[id]">>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req, { role: "owner" });
  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ error: { code: "not_found", message: "Taklif topilmadi" } }, { status: 404 });
  return json(await revokeInvite(ctx, id));
});
