import "server-only";

/**
 * TMDB (themoviedb.org) — only for filling in a title's details (poster, year, genres,
 * description, trailer) when an admin adds it. Set TMDB_API_KEY to either the v3 API key
 * or the v4 "read access token". Without it, details are typed in by hand.
 */

const KEY = process.env.TMDB_API_KEY?.trim() ?? "";
export const tmdbEnabled = () => !!KEY;
const IMG = "https://image.tmdb.org/t/p/";

async function get(path: string, params: Record<string, string> = {}) {
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const bearer = KEY.startsWith("eyJ");
  if (!bearer) url.searchParams.set("api_key", KEY);
  const res = await fetch(url, {
    headers: bearer ? { Authorization: `Bearer ${KEY}`, Accept: "application/json" } : { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`TMDB answered ${res.status}`);
  return res.json();
}

type Hit = { id: number; media_type?: string; title?: string; name?: string; release_date?: string; first_air_date?: string; poster_path?: string | null };

export async function tmdbSearch(query: string) {
  const body = (await get("/search/multi", { query, include_adult: "false" })) as { results: Hit[] };
  return body.results
    .filter((r) => r.media_type === "movie" || r.media_type === "tv")
    .slice(0, 12)
    .map((r) => ({
      tmdbId: r.id,
      kind: r.media_type === "tv" ? ("series" as const) : ("movie" as const),
      title: r.title ?? r.name ?? "",
      year: Number((r.release_date || r.first_air_date || "").slice(0, 4)) || null,
      poster: r.poster_path ? `${IMG}w185${r.poster_path}` : null,
    }));
}

export async function tmdbDetails(kind: "movie" | "series", id: number) {
  const d = await get(`/${kind === "series" ? "tv" : "movie"}/${id}`, { append_to_response: "videos" });
  const trailer = (d.videos?.results ?? []).find(
    (v: { site: string; type: string; official?: boolean }) => v.site === "YouTube" && v.type === "Trailer",
  ) as { key: string } | undefined;
  return {
    tmdbId: id,
    kind,
    title: (d.title ?? d.name ?? "") as string,
    year: Number(((d.release_date || d.first_air_date || "") as string).slice(0, 4)) || null,
    genre: ((d.genres ?? []) as { name: string }[])
      .slice(0, 3)
      .map((g) => g.name)
      .join(", "),
    description: (d.overview ?? "") as string,
    rating: typeof d.vote_average === "number" ? Math.round(d.vote_average * 10) / 10 : null,
    posterUrl: d.poster_path ? `${IMG}w500${d.poster_path}` : null,
    backdropUrl: d.backdrop_path ? `${IMG}w1280${d.backdrop_path}` : null,
    trailerUrl: trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : null,
  };
}
