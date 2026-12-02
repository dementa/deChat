import { getCurrentUser } from "@/server/auth";
import { error, json, readJson } from "@/server/http";
import { aiEnabled, clearHistory, DAILY_LIMIT, history, reply, usedToday } from "@/server/ai";

/**
 * deChat AI assistant.
 *   GET    → { messages, used, limit, enabled }
 *   POST   { text } → streams the reply as plain text (saved when done)
 *   DELETE → start over (clears this person's history)
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  return json({ messages: history(user.id), used: usedToday(user.id), limit: DAILY_LIMIT, enabled: aiEnabled() });
}

/** Switched off: the assistant chat was replaced by the AI stand-in. */
const ASSISTANT_ON = false;

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!ASSISTANT_ON) return error("deChat AI chat has been switched off", 410);
  if (!aiEnabled()) return error("deChat AI isn't switched on yet", 501);
  if (usedToday(user.id) >= DAILY_LIMIT) return error(`You've used today's ${DAILY_LIMIT} messages. Come back tomorrow!`, 429);
  const body = await readJson(req);
  const text = typeof body.text === "string" ? body.text.trim().slice(0, 4000) : "";
  if (!text) return error("Type a message", 400);

  const enc = new TextEncoder();
  const abort = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      try {
        await reply(user, text, (t) => ctrl.enqueue(enc.encode(t)), abort.signal);
      } catch (err) {
        if (!abort.signal.aborted) {
          console.error("[ai] reply failed:", err);
          ctrl.enqueue(enc.encode("\n\n⚠️ Sorry, I couldn't answer just now. Please try again."));
        }
      }
      ctrl.close();
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}

export async function DELETE() {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  clearHistory(user.id);
  return json({ ok: true });
}
