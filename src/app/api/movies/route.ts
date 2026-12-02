import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { error, json, readJson } from "@/server/http";
import { continueWatching, createMovie, featuredMovies, getMovie, isMovieAdmin, listMovies, movieFields } from "@/server/movies";
import { tmdbEnabled } from "@/server/tmdb";
import { aiEnabled } from "@/server/ai";

/**
 * deChat's own movie library.
 *   GET  /api/movies?type=movies|series|all&page=1&search=...&genre=...
 *        → { items, pagination, admin, tmdb, continue? }  (continue only on page 1 without a search)
 *   POST /api/movies  { kind, title, year, genre, description, vj, rating, trailerUrl, posterUrl, backdropUrl, tmdbId, published }  (admins)
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  const admin = isMovieAdmin(user);
  const q = req.nextUrl.searchParams;
  const type = q.get("type");
  const page = Math.max(1, Math.min(1000, Number(q.get("page")) || 1));
  const search = (q.get("search") ?? "").trim().slice(0, 80);
  const genre = (q.get("genre") ?? "").trim().slice(0, 40);
  const result = listMovies({
    kind: type === "series" ? "series" : type === "movies" ? "movie" : undefined,
    search,
    genre,
    page,
    limit: 48,
    includeDrafts: admin && q.get("drafts") !== "0",
  });
  return json({
    ...result,
    admin,
    tmdb: admin && tmdbEnabled(),
    ai: admin && aiEnabled(),
    continue: page === 1 && !search && !genre ? continueWatching(user.id) : undefined,
    featured: page === 1 && !search && !genre ? featuredMovies() : undefined,
  });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can add titles", 403);
  const fields = movieFields(await readJson(req));
  if (!fields.title) return error("A title is needed", 400);
  const id = createMovie(user, fields);
  return json({ movie: getMovie(id, user.id, true) }, 201);
}
