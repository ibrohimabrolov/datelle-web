import type { NextRequest } from "next/server";
import { assertSameOrigin, body, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { deleteItem, itemPatchSchema, patchItem } from "@/server/panel/smeta";
import { limit } from "@/server/ratelimit";

type Ctx = RouteContext<"/api/panel/orders/[id]/items/[itemId]">;

export const PATCH = route<Ctx>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:write:${ctx.user.id}`, 300, 3600);
  const { id, itemId } = await params;
  return json(await patchItem(ctx, id, itemId, await body(req, itemPatchSchema)));
});

export const DELETE = route<Ctx>(async (req: NextRequest, { params }) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req);
  await limit(`panel:write:${ctx.user.id}`, 300, 3600);
  const { id, itemId } = await params;
  return json(await deleteItem(ctx, id, itemId));
});
