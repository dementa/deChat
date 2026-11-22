import { readFile } from "node:fs/promises";
import { serve } from "@/server/blobs";
import { error, withUser } from "@/server/http";
import { avatarPath } from "@/server/profile";

/** A user's profile photo, for signed-in users. URLs carry ?v=<version>, so they can be cached for good. */
export async function GET(_req: Request, ctx: RouteContext<"/api/avatars/[id]">) {
  const { id } = await ctx.params;
  return withUser(async () => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return error("Not found", 404);
    const res = await serve(`avatars/${id}.jpg`, {
      type: "image/jpeg",
      local: async () => {
        const bytes = await readFile(/*turbopackIgnore: true*/ avatarPath(id));
        return new Response(new Uint8Array(bytes), {
          headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "private, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
          },
        });
      },
    }).catch(() => null);
    return res ?? error("Not found", 404);
  });
}
