import type { NextRequest } from "next/server";
import { setTrialEnd, trialSchema } from "@/server/subscriptions";
import { requireAdmin } from "@/server/admin";
import { assertSameOrigin, body, json, route } from "@/server/http";

export const POST = route(async (req: NextRequest, ctx: RouteContext<"/api/admin/floreal/[id]/trial">) => {
  assertSameOrigin(req);
  await requireAdmin();
  const { id } = await ctx.params;
  const { trialEndsAt } = await body(req, trialSchema);
  return json(await setTrialEnd(id, trialEndsAt));
});
