import { readFile } from "node:fs/promises";
import { error, withUser } from "@/server/http";
import { avatarPath } from "@/server/profile";

/** A user's profile photo, for signed-in users. URLs carry ?v=<version>, so they can be cached for good. */
export async function GET(_req: Request, ctx: RouteContext<"/api/avatars/[id]">) {
  const { id } = await ctx.params;
  return withUser(async () => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return error("Not found", 404);
    const bytes = await readFile(avatarPath(id)).catch(() => null);
    if (!bytes) return error("Not found", 404);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
