import { readFile } from "node:fs/promises";
import { serve } from "@/server/blobs";
import { error, json, withUser } from "@/server/http";
import { forgetSticker, getSticker, saveSticker, StickerError, stickerPath } from "@/server/stickers";

type Ctx = RouteContext<"/api/stickers/[id]">;

/** The image itself. Ids are random, and anyone signed in who was sent one can see it. */
export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser(async () => {
    const s = getSticker(id);
    if (!s || id.startsWith("b:")) return error("Not found", 404);
    const res = await serve(`stickers/${id}`, {
      type: s.type,
      local: async () =>
        new Response(new Uint8Array(await readFile(/*turbopackIgnore: true*/ stickerPath(id))), {
          headers: {
            "Content-Type": s.type,
            "Cache-Control": "private, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
          },
        }),
    }).catch(() => null);
    return res ?? error("Not found", 404);
  });
}

/** Save it to my stickers. */
export async function PUT(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser((user) => {
    try {
      saveSticker(user.id, id);
      return json({ ok: true });
    } catch (e) {
      if (e instanceof StickerError) return error(e.message, e.status);
      throw e;
    }
  });
}

/** Remove it from my stickers. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser((user) => {
    forgetSticker(user.id, id);
    return json({ ok: true });
  });
}
