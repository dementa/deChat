import { error, json, withUser } from "@/server/http";
import { findLyrics } from "@/server/lyrics";

/** GET ?title=&artist=&duration= → { synced: [{ t, line }] | null, plain, source } (signed-in only). */
export async function GET(req: Request) {
  return withUser(async () => {
    const q = new URL(req.url).searchParams;
    const title = q.get("title") ?? "";
    if (!title.trim()) return error("No title", 400);
    const duration = Number(q.get("duration"));
    try {
      const lyrics = await findLyrics(title, q.get("artist") ?? "", Number.isFinite(duration) && duration > 0 ? duration : null);
      return json(lyrics);
    } catch (e) {
      console.error("[lyrics] lookup failed:", e);
      return error("Lyrics aren't available right now", 502);
    }
  });
}
