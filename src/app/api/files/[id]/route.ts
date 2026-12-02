import { createReadStream, existsSync } from "node:fs";
import { Readable } from "node:stream";
import type { NextRequest } from "next/server";
import { canAccessFile, filePath, getFile, isInline } from "@/server/files";
import { r2Object, serve } from "@/server/blobs";
import { error, withUser } from "@/server/http";

/** Serve an attachment to anyone who can see it (see canAccessFile). Supports Range so video can seek. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/files/[id]">) {
  const { id } = await ctx.params;
  return withUser((user) => {
    const file = getFile(id);
    if (!file || !canAccessFile(user.id, file.id)) return error("File not found", 404);

    const download = req.nextUrl.searchParams.has("download") || !isInline(file.type);
    const headers = new Headers({
      "Content-Type": isInline(file.type) ? file.type : "application/octet-stream",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });

    // Moved to R2. Encrypted files (and ?proxy) come through here: the page reads them with
    // fetch(), which can't follow a redirect to R2. Others: send the browser straight there.
    if (!existsSync(filePath(file.id)) && (file.encrypted || req.nextUrl.searchParams.has("proxy"))) {
      // Pass a Range on to R2, so reading a song's cover (its first few hundred KB) doesn't
      // pull the whole file through this server.
      const range = /^bytes=\d*-\d*$/.test(req.headers.get("range") ?? "") ? req.headers.get("range") : null;
      return r2Object(`files/${file.id}`, range).then((r) => {
        if (!r?.body) return error("File not found", 404);
        const h = new Headers({
          "Content-Type": file.encrypted ? "application/octet-stream" : file.type,
          "Content-Length": r.headers.get("content-length") ?? String(file.size),
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        });
        const cr = r.headers.get("content-range");
        if (cr) h.set("Content-Range", cr);
        return new Response(r.body, { status: r.status === 206 ? 206 : 200, headers: h });
      });
    }
    if (!existsSync(filePath(file.id))) {
      return serve(`files/${file.id}`, {
        type: isInline(file.type) ? file.type : "application/octet-stream",
        disposition: headers.get("Content-Disposition")!,
        local: async () => error("File not found", 404),
      }).then((r) => r ?? error("File not found", 404));
    }

    let start = 0;
    let end = file.size - 1;
    let status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(Number(range[2]), end);
      } else {
        start = Math.max(0, file.size - Number(range[2]));
      }
      if (start > end || start >= file.size) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.size}` } });
      }
      status = 206;
      headers.set("Content-Range", `bytes ${start}-${end}/${file.size}`);
    }
    headers.set("Content-Length", String(end - start + 1));

    const stream = createReadStream(/*turbopackIgnore: true*/ filePath(file.id), { start, end });
    return new Response(Readable.toWeb(stream) as ReadableStream, { status, headers });
  });
}
