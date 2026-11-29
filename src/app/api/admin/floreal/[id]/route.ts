import { adminStudio } from "@/server/subscriptions";
import { requireAdmin } from "@/server/admin";
import { json, route } from "@/server/http";

export const GET = route(async (_req: Request, ctx: RouteContext<"/api/admin/floreal/[id]">) => {
  await requireAdmin();
  const { id } = await ctx.params;
  return json(await adminStudio(id));
});
