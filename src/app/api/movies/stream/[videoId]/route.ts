import { Readable } from "node:stream";
import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { diskStream, serve } from "@/server/blobs";
import { error } from "@/server/http";
import { diskSize, getVideo, isMovieAdmin, videoKey } from "@/server/movies";

/**
 * Play a library video, for signed-in users. Supports Range so players can seek; once the
 * file has moved to R2 the browser is sent there with a signed link that lasts 12 hours (R2 handles Range too).
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/movies/stream/[videoId]">) {
  const { videoId } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  const video = getVideo(videoId);
  if (!video || (!video.published && !isMovieAdmin(user))) return error("Not found", 404);

  const key = videoKey(video.id);
  const headers = new Headers({
    "Content-Type": video.type,
    "Content-Disposition": "inline",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });

  const size = await diskSize(key);
  if (size === null) {
    return (await serve(key, {
      type: video.type,
      disposition: "inline",
      // The player keeps reading from the link it was redirected to, so it must outlast a long movie.
      expires: 12 * 3600,
      local: async () => error("Not found", 404),
    })) ?? error("Not found", 404);
  }

  let start = 0;
  let end = size - 1;
  let status = 200;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), end);
    } else {
      start = Math.max(0, size - Number(range[2]));
    }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    status = 206;
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  headers.set("Content-Length", String(end - start + 1));
  return new Response(Readable.toWeb(diskStream(key, { start, end })) as ReadableStream, { status, headers });
}
