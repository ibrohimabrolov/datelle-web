import type { NextRequest } from "next/server";
import { z } from "zod";
import { assertSameOrigin, body, json, route } from "@/server/http";
import { requireStudio } from "@/server/panel/auth";
import { setStudioLogo } from "@/server/panel/files";

export const PUT = route(async (req: NextRequest) => {
  assertSameOrigin(req);
  const ctx = await requireStudio(req, { role: "owner" });
  const { fileId } = await body(req, z.object({ fileId: z.uuid().nullable() }));
  return json(await setStudioLogo(ctx, fileId));
});
