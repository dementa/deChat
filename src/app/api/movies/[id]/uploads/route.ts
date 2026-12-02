import { getCurrentUser } from "@/server/auth";
import { error, json, readJson } from "@/server/http";
import { getMovie, isMovieAdmin, MOVIE_MAX } from "@/server/movies";
import { CHUNK_MAX, openUploads, startUpload } from "@/server/movie-uploads";

const VIDEO = /^video\/(mp4|webm|quicktime|x-matroska|ogg)$/;

/**
 * Resumable uploads for a title (movie admins). See src/server/movie-uploads.ts.
 *   GET  → { uploads }  unfinished ones, to resume
 *   POST { name, type, size, season?, episode?, title?, duration?, width?, height? } → { upload, chunkMax }
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/movies/[id]/uploads">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can upload", 403);
  return json({ uploads: openUploads(id) });
}

export async function POST(req: Request, ctx: RouteContext<"/api/movies/[id]/uploads">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can upload", 403);
  const movie = getMovie(id, user.id, true);
  if (!movie) return error("This title was deleted", 404);

  const b = await readJson(req);
  const type = typeof b.type === "string" ? b.type.toLowerCase() : "";
  if (!VIDEO.test(type)) return error("Upload an MP4, MOV, MKV or WebM video. Other formats need converting to MP4 first.", 415);
  const size = Number(b.size);
  if (!Number.isSafeInteger(size) || size <= 0) return error("Empty file", 400);
  if (size > MOVIE_MAX) return error("Videos are limited to 8 GB", 413);
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
  const int = (v: unknown, max: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : 0);
  const pos = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < max ? v : undefined);
  const series = movie.kind === "series";

  const upload = startUpload(id, user.id, {
    name: str(b.name, 200).replace(/[/\\]/g, "_") || "video",
    type,
    size,
    season: series ? Math.max(1, int(b.season, 999)) : 0,
    episode: series ? Math.max(1, int(b.episode, 9999)) : 0,
    title: str(b.title, 200),
    duration: pos(b.duration, 48 * 3600),
    width: pos(b.width, 100_000) && Math.round(pos(b.width, 100_000)!),
    height: pos(b.height, 100_000) && Math.round(pos(b.height, 100_000)!),
  });
  return json({ upload, chunkMax: CHUNK_MAX }, 201);
}
