import type { NextRequest } from "next/server";
import { addSubscriptionPayment, subPaymentSchema } from "@/server/subscriptions";
import { requireAdmin } from "@/server/admin";
import { assertSameOrigin, body, json, route } from "@/server/http";

export const POST = route(async (req: NextRequest, ctx: RouteContext<"/api/admin/floreal/[id]/payments">) => {
  assertSameOrigin(req);
  await requireAdmin();
  const { id } = await ctx.params;
  return json(await addSubscriptionPayment(id, await body(req, subPaymentSchema)), { status: 201 });
});
