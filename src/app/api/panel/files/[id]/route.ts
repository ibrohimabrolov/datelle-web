import type { NextRequest } from "next/server";
import { route } from "@/server/http";
import { readFile } from "@/server/panel/files";

/* Ids are random and files never change (a new upload = a new id), so the browser may keep them
   for a year — but only privately: they are a studio's own pictures. */
export const GET = route(async (_req: NextRequest, ctx: RouteContext<"/api/panel/files/[id]">) => {
  const { id } = await ctx.params;
  const f = await readFile(id);
  return new Response(new Uint8Array(f.data), {
    headers: {
      "content-type": f.mime,
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
      "content-disposition": "inline",
    },
  });
});
