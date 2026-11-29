import type { NextRequest } from "next/server";
import { json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { eventProfit } from "@/server/panel/expenses";

type Ctx = RouteContext<"/api/panel/expenses/event/[orderId]">;

export const GET = route<Ctx>(async (req: NextRequest, { params }) => {
  const ctx = await requireStudio(req, { role: "owner" });
  return json(await eventProfit(ctx, (await params).orderId));
});
