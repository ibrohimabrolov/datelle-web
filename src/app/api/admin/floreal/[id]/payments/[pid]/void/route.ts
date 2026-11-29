import type { NextRequest } from "next/server";
import { voidSubscriptionPayment } from "@/server/subscriptions";
import { requireAdmin } from "@/server/admin";
import { assertSameOrigin, json, route } from "@/server/http";

export const POST = route(async (req: NextRequest, ctx: RouteContext<"/api/admin/floreal/[id]/payments/[pid]/void">) => {
  assertSameOrigin(req);
  await requireAdmin();
  const { id, pid } = await ctx.params;
  return json(await voidSubscriptionPayment(id, pid));
});
