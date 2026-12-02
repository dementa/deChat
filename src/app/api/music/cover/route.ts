import { error, withUser } from "@/server/http";
import { findCover } from "@/server/covers";

/**
 * GET ?title=&artist= → the song's album cover image (proxied, so the page can read its colours),
 * 404 when there isn't one. Signed-in only.
 */
export async function GET(req: Request) {
  return withUser(async () => {
    const q = new URL(req.url).searchParams;
    try {
      const found = await findCover(q.get("title") ?? "", q.get("artist") ?? "");
      if (!found) return error("No cover", 404);
      // Only Apple's image CDN, never an arbitrary URL.
      if (!/^https:\/\/is\d+-ssl\.mzstatic\.com\//.test(found.url)) return error("No cover", 404);
      const img = await fetch(found.url, { signal: AbortSignal.timeout(8000) });
      if (!img.ok || !img.body) return error("No cover", 404);
      return new Response(img.body, {
        headers: {
          "Content-Type": img.headers.get("content-type") ?? "image/jpeg",
          "Cache-Control": "private, max-age=2592000, immutable",
          "X-Album": encodeURIComponent(found.album ?? ""),
        },
      });
    } catch (e) {
      console.error("[covers] lookup failed:", e);
      return error("Cover lookup failed", 502);
    }
  });
}
