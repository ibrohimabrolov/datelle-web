import type { NextRequest } from "next/server";
import { assertSameOrigin, clientIp, json, route } from "@/server/http";
import { acceptOffer } from "@/server/offer";
import { limit } from "@/server/ratelimit";

/* Public: the client taps "Qabul qilaman" on the offer page. The token is the only key. */
export const POST = route<RouteContext<"/api/offer/[token]/accept">>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  await limit(`offer:accept:${clientIp(req)}`, 20, 3600);
  const { acceptedAt } = await acceptOffer((await params).token);
  return json({ acceptedAt });
});
