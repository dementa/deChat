import { createReadStream, existsSync, statSync } from "node:fs";
import { Readable } from "node:stream";
import type { NextRequest } from "next/server";
import { serve } from "@/server/blobs";
import { error, withUser } from "@/server/http";
import { storyPath, visibleStory } from "@/server/stories";

/** A story's photo or video, for people allowed to see it. Supports Range so video can seek. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/stories/[id]/media">) {
  const { id } = await ctx.params;
  return withUser(async (user) => {
    const story = visibleStory(user.id, id);
    if (!story || story.kind === "text" || !story.type) return error("Status not found", 404);
    const file = storyPath(story.id);
    const headers = new Headers({
      "Content-Type": story.type,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    if (!existsSync(/*turbopackIgnore: true*/ file)) {
      const r = await serve(`stories/${story.id}`, { type: story.type, local: async () => error("Status not found", 404) });
      return r ?? error("Status not found", 404);
    }
    const size = statSync(/*turbopackIgnore: true*/ file).size;
    let start = 0;
    let end = size - 1;
    let status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(Number(range[2]), end);
      } else start = Math.max(0, size - Number(range[2]));
      if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
      status = 206;
      headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    }
    headers.set("Content-Length", String(end - start + 1));
    const stream = createReadStream(/*turbopackIgnore: true*/ file, { start, end });
    return new Response(Readable.toWeb(stream) as ReadableStream, { status, headers });
  });
}
