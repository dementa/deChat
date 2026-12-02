import { getCurrentUser } from "@/server/auth";
import { error, json } from "@/server/http";
import { isMovieAdmin } from "@/server/movies";
import { completeUpload, OffsetMismatch } from "@/server/movie-uploads";

/** POST → { upload } with status "processing" (poll GET until "done"), or 409 { received } if pieces are missing. */
export async function POST(_req: Request, ctx: RouteContext<"/api/movies/uploads/[uploadId]/complete">) {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can upload", 403);
  try {
    const upload = await completeUpload((await ctx.params).uploadId);
    return upload ? json({ upload }) : error("Upload not found", 404);
  } catch (err) {
    if (err instanceof OffsetMismatch) return Response.json({ error: "Missing pieces", received: err.received }, { status: 409 });
    throw err;
  }
}
