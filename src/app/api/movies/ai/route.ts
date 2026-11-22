import { getCurrentUser } from "@/server/auth";
import { error, json, readJson } from "@/server/http";
import { aiEnabled, suggestMovie } from "@/server/ai";
import { isMovieAdmin } from "@/server/movies";

/** POST { title, kind?, year?, notes? } → { suggestion }: AI-written details for a new title (movie admins). */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isMovieAdmin(user)) return error("Only movie admins", 403);
  if (!aiEnabled()) return error("AI isn't set up yet (OPENAI_API_KEY)", 501);
  const b = await readJson(req);
  const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const title = s(b.title, 200);
  if (!title) return error("Type the title first", 400);
  try {
    return json({ suggestion: await suggestMovie({ title, kind: s(b.kind, 10), year: s(b.year, 4), notes: s(b.notes, 1000) }) });
  } catch (err) {
    console.error("[ai] movie helper failed:", err);
    return error(err instanceof Error && err.message.startsWith("The AI") ? err.message : "The AI is busy, try again", 502);
  }
}
