import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { error, json } from "@/server/http";
import { isMovieAdmin } from "@/server/movies";
import { tmdbDetails, tmdbEnabled, tmdbSearch } from "@/server/tmdb";

/**
 * Look up details to fill in a new title (admins, needs TMDB_API_KEY).
 *   GET /api/movies/tmdb?q=avatar             → { results }
 *   GET /api/movies/tmdb?id=19995&kind=movie  → { details }
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins", 403);
  if (!tmdbEnabled()) return error("TMDB isn't set up (TMDB_API_KEY)", 501);
  const q = req.nextUrl.searchParams;
  try {
    const id = Number(q.get("id"));
    if (Number.isInteger(id) && id > 0) return json({ details: await tmdbDetails(q.get("kind") === "series" ? "series" : "movie", id) });
    const query = (q.get("q") ?? "").trim().slice(0, 80);
    return json({ results: query ? await tmdbSearch(query) : [] });
  } catch (err) {
    return error(err instanceof Error ? err.message : "TMDB failed", 502);
  }
}
