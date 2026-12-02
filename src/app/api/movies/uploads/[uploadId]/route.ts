import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { error, json } from "@/server/http";
import { isMovieAdmin } from "@/server/movies";
import { cancelUpload, CHUNK_MAX, getUpload, OffsetMismatch, writeChunk } from "@/server/movie-uploads";

/**
 * One resumable upload (movie admins).
 *   GET                       → { upload }  (how much we have, or whether processing is done)
 *   PUT ?offset=N  raw bytes  → { received }  409 { received } if a piece is missing
 *   DELETE                    → cancel and drop what we have
 */
async function admin() {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins can upload", 403);
  return null;
}

export async function GET(_req: Request, ctx: RouteContext<"/api/movies/uploads/[uploadId]">) {
  const denied = await admin();
  if (denied) return denied;
  const upload = getUpload((await ctx.params).uploadId);
  return upload ? json({ upload }) : error("Upload not found", 404);
}

export async function PUT(req: NextRequest, ctx: RouteContext<"/api/movies/uploads/[uploadId]">) {
  const denied = await admin();
  if (denied) return denied;
  const { uploadId } = await ctx.params;
  const offset = Number(req.nextUrl.searchParams.get("offset"));
  if (!Number.isSafeInteger(offset) || offset < 0) return error("Bad offset", 400);
  if (Number(req.headers.get("content-length") ?? 0) > CHUNK_MAX) return error("Piece too big", 413);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (!bytes.length || bytes.length > CHUNK_MAX) return error("Bad piece", 400);
  try {
    return json({ received: await writeChunk(uploadId, offset, bytes) });
  } catch (err) {
    if (err instanceof OffsetMismatch) return Response.json({ error: "Out of order", received: err.received }, { status: 409 });
    if (err instanceof RangeError) return error("Piece goes past the end of the file", 400);
    if (err instanceof Error && err.message === "gone") return error("Upload not found", 404);
    console.error("[movies] chunk write failed:", err);
    return error("Couldn't save that piece", 500);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/movies/uploads/[uploadId]">) {
  const denied = await admin();
  if (denied) return denied;
  await cancelUpload((await ctx.params).uploadId);
  return json({ ok: true });
}
