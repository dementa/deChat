import { getCurrentUser } from "@/server/auth";
import { error, json, readJson } from "@/server/http";
import { deleteMovie, getMovie, isMovieAdmin, movieFields, updateMovie } from "@/server/movies";

/**
 * One title with its videos (the movie, or every episode).
 *   GET    /api/movies/<id>
 *   PATCH  /api/movies/<id>   same fields as POST /api/movies (admins)
 *   DELETE /api/movies/<id>   removes the title and its files (admins)
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/movies/[id]">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  const movie = getMovie(id, user.id, isMovieAdmin(user));
  return movie ? json({ movie }) : error("Not found", 404);
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/movies/[id]">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can edit titles", 403);
  if (!updateMovie(id, movieFields(await readJson(req)))) return error("Not found", 404);
  return json({ movie: getMovie(id, user.id, true) });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/movies/[id]">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can delete titles", 403);
  return (await deleteMovie(id)) ? json({ ok: true }) : error("Not found", 404);
}
