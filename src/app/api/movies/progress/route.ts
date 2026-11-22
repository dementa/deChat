import { getCurrentUser } from "@/server/auth";
import { error, json, readJson } from "@/server/http";
import { saveProgress } from "@/server/movies";

/** POST { videoId, position, duration? } — remember where this person stopped. */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  const b = await readJson(req);
  const position = Number(b.position);
  const duration = Number(b.duration);
  if (typeof b.videoId !== "string" || !Number.isFinite(position) || position < 0) return error("Bad request", 400);
  const ok = saveProgress(user.id, b.videoId, Math.round(position), Number.isFinite(duration) && duration > 0 ? Math.round(duration) : null);
  return ok ? json({ ok: true }) : error("Not found", 404);
}
