import type { NextRequest } from "next/server";
import { endSession } from "@/server/auth";
import { assertSameOrigin, json, marketRoute } from "@/server/http";

export const POST = marketRoute(async (req: NextRequest) => {
  assertSameOrigin(req);
  await endSession();
  return json({ ok: true });
});
