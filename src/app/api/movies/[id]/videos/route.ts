import { getCurrentUser } from "@/server/auth";
import { TooLarge } from "@/server/files";
import { error, json } from "@/server/http";
import { addVideo, getMovie, isMovieAdmin, MOVIE_MAX, VIDEO_TYPES } from "@/server/movies";

/**
 * Upload a video for a title, sent as the raw request body (admins).
 * Headers: Content-Type, X-File-Name (URI-encoded), X-Season, X-Episode, X-Title (URI-encoded),
 * optional X-Duration / X-Width / X-Height.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/movies/[id]/videos">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can upload", 403);
  const movie = getMovie(id, user.id, true);
  if (!movie) return error("Not found", 404);
  if (Number(req.headers.get("content-length") ?? 0) > MOVIE_MAX) return error("Videos are limited to 8 GB", 413);
  if (!req.body) return error("No file", 400);

  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!VIDEO_TYPES.test(type)) return error("Upload an MP4 or WebM video", 415);
  const text = (h: string, max: number) => {
    try {
      return decodeURIComponent(req.headers.get(h) ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
    } catch {
      return "";
    }
  };
  const int = (h: string, max: number) => {
    const n = Number(req.headers.get(h));
    return Number.isInteger(n) && n >= 0 && n <= max ? n : 0;
  };
  const pos = (h: string, max: number) => {
    const n = Number(req.headers.get(h));
    return Number.isFinite(n) && n > 0 && n < max ? n : undefined;
  };
  const series = movie.kind === "series";

  try {
    const video = await addVideo(id, req.body, {
      name: text("x-file-name", 200).replace(/[/\\]/g, "_") || "video",
      type,
      season: series ? Math.max(1, int("x-season", 999)) : 0,
      episode: series ? Math.max(1, int("x-episode", 9999)) : 0,
      title: text("x-title", 200),
      duration: pos("x-duration", 48 * 3600),
      width: pos("x-width", 100_000) && Math.round(pos("x-width", 100_000)!),
      height: pos("x-height", 100_000) && Math.round(pos("x-height", 100_000)!),
    });
    if (!video) return error("That title was deleted", 404);
    return json({ video }, 201);
  } catch (err) {
    if (err instanceof TooLarge) return error("Videos are limited to 8 GB", 413);
    console.error("[movies] upload failed:", err);
    return error("Upload failed", 400);
  }
}
