import { readFile } from "node:fs/promises";
import { getCurrentUser } from "@/server/auth";
import { localPath, serve } from "@/server/blobs";
import { TooLarge } from "@/server/files";
import { error, json } from "@/server/http";
import { clearPoster, getPosterVersion, isMovieAdmin, posterKey, POSTER_MAX, setPoster } from "@/server/movies";

/**
 * An uploaded poster (JPEG, resized by the browser first).
 *   GET    /api/movies/<id>/poster?v=<version>   (cached for good: the version changes with each upload)
 *   PUT    raw image/jpeg body (admins)
 *   DELETE back to the poster link (admins)
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/movies/[id]/poster">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!getPosterVersion(id)) return error("Not found", 404);
  const res = await serve(posterKey(id), {
    type: "image/jpeg",
    local: async () =>
      new Response(new Uint8Array(await readFile(/*turbopackIgnore: true*/ localPath(posterKey(id)))), {
        headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" },
      }),
  }).catch(() => null);
  return res ?? error("Not found", 404);
}

export async function PUT(req: Request, ctx: RouteContext<"/api/movies/[id]/poster">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can change posters", 403);
  if ((req.headers.get("content-type") ?? "").split(";")[0].trim() !== "image/jpeg") return error("Send a JPEG", 415);
  if (Number(req.headers.get("content-length") ?? 0) > POSTER_MAX) return error("Posters are limited to 5 MB", 413);
  if (!req.body) return error("No file", 400);
  try {
    const poster = await setPoster(id, req.body, "image/jpeg");
    return poster ? json({ poster }) : error("Not found", 404);
  } catch (err) {
    if (err instanceof TooLarge) return error("Posters are limited to 5 MB", 413);
    return error("Upload failed", 400);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/movies/[id]/poster">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can change posters", 403);
  await clearPoster(id);
  return json({ ok: true });
}
