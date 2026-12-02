import "server-only";
import { readFile } from "node:fs/promises";
import { getCurrentUser } from "./auth";
import { localPath, serve } from "./blobs";
import { TooLarge } from "./files";
import { error, json } from "./http";
import { backdropKey, clearPicture, getPictureVersion, isMovieAdmin, posterKey, POSTER_MAX, setPicture, type Picture } from "./movies";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Route handlers for a title's uploaded picture (JPEG, resized by the browser first):
 * the portrait poster at /api/movies/<id>/poster and the landscape one at /backdrop.
 *   GET    ?v=<version>   (cached for good: the version changes with each upload)
 *   PUT    raw image/jpeg body (admins)
 *   DELETE back to the picture link (admins)
 */
export function pictureRoutes(which: Picture) {
  const key = (id: string) => (which === "poster" ? posterKey(id) : backdropKey(id));

  async function GET(_req: Request, ctx: Ctx) {
    const { id } = await ctx.params;
    const user = await getCurrentUser();
    if (!user) return error("Not signed in", 401);
    if (!getPictureVersion(id, which)) return error("Not found", 404);
    const res = await serve(key(id), {
      type: "image/jpeg",
      local: async () =>
        new Response(new Uint8Array(await readFile(/*turbopackIgnore: true*/ localPath(key(id)))), {
          headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" },
        }),
    }).catch(() => null);
    return res ?? error("Not found", 404);
  }

  async function PUT(req: Request, ctx: Ctx) {
    const { id } = await ctx.params;
    const user = await getCurrentUser();
    if (!user) return error("Not signed in", 401);
    if (!isMovieAdmin(user)) return error("Only movie admins can change pictures", 403);
    if ((req.headers.get("content-type") ?? "").split(";")[0].trim() !== "image/jpeg") return error("Send a JPEG", 415);
    if (Number(req.headers.get("content-length") ?? 0) > POSTER_MAX) return error("Pictures are limited to 5 MB", 413);
    if (!req.body) return error("No file", 400);
    try {
      const url = await setPicture(id, which, req.body, "image/jpeg");
      return url ? json({ [which]: url }) : error("Not found", 404);
    } catch (err) {
      if (err instanceof TooLarge) return error("Pictures are limited to 5 MB", 413);
      return error("Upload failed", 400);
    }
  }

  async function DELETE(_req: Request, ctx: Ctx) {
    const { id } = await ctx.params;
    const user = await getCurrentUser();
    if (!user) return error("Not signed in", 401);
    if (!isMovieAdmin(user)) return error("Only movie admins can change pictures", 403);
    await clearPicture(id, which);
    return json({ ok: true });
  }

  return { GET, PUT, DELETE };
}
