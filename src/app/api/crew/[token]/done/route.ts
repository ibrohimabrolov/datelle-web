import type { NextRequest } from "next/server";
import { assertSameOrigin, clientIp, json, route } from "@/server/http";
import { markDone } from "@/server/crew";
import { limit } from "@/server/ratelimit";

/* Public: "Montaj tugadi" on the day-of sheet — once; the studio team gets a bot message */
export const POST = route<RouteContext<"/api/crew/[token]/done">>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  await limit(`crew:done:${clientIp(req)}`, 30, 3600);
  const { doneAt } = await markDone((await params).token);
  return json({ doneAt });
});
