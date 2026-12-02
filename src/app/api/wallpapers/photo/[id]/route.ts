import { readFile } from "node:fs/promises";
import { localPath, serve } from "@/server/blobs";
import { error, withUser } from "@/server/http";
import { photoOwner } from "@/server/wallpapers";

/** My wallpaper photo (nobody else's). */
export async function GET(_req: Request, ctx: RouteContext<"/api/wallpapers/photo/[id]">) {
  const { id } = await ctx.params;
  return withUser(async (user) => {
    if (photoOwner(id) !== user.id) return error("Not found", 404);
    const headers = {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    };
    const r = await serve(`wallpapers/${id}`, {
      type: "image/jpeg",
      local: async () => new Response(new Uint8Array(await readFile(/*turbopackIgnore: true*/ localPath(`wallpapers/${id}`))), { headers }),
    });
    return r ?? error("Not found", 404);
  });
}
