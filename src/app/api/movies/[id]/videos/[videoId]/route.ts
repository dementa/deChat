import { getCurrentUser } from "@/server/auth";
import { error, json, readJson } from "@/server/http";
import { deleteVideo, isMovieAdmin, updateVideo } from "@/server/movies";

/**
 * PATCH  { season?, episode?, title? }  renumber/rename an episode (admins)
 * DELETE                                 remove a video and its file (admins)
 */
export async function PATCH(req: Request, ctx: RouteContext<"/api/movies/[id]/videos/[videoId]">) {
  const { id, videoId } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can edit", 403);
  const b = await readJson(req);
  const int = (v: unknown, max: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : undefined);
  const ok = updateVideo(id, videoId, {
    season: int(b.season, 999),
    episode: int(b.episode, 9999),
    title: typeof b.title === "string" ? b.title.trim().slice(0, 200) : undefined,
  });
  return ok ? json({ ok: true }) : error("Not found", 404);
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/movies/[id]/videos/[videoId]">) {
  const { id, videoId } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can delete", 403);
  return (await deleteVideo(id, videoId)) ? json({ ok: true }) : error("Not found", 404);
}
