import type { NextRequest } from "next/server";
import { z } from "zod";
import { assertSameOrigin, body, clientIp, json, route } from "@/server/http";
import { checkLine } from "@/server/crew";
import { limit } from "@/server/ratelimit";

const schema = z.object({ key: z.string().max(40), on: z.boolean() });

/* Public: a crew member ticks a line on the day-of sheet. The token is the only key. */
export const POST = route<RouteContext<"/api/crew/[token]/check">>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  await limit(`crew:check:${clientIp(req)}`, 600, 3600);
  const { key, on } = await body(req, schema);
  return json(await checkLine((await params).token, key, on));
});
