import { json, readJson, withUser, error } from "@/server/http";
import { practice, StandinError } from "@/server/standin";

/** Body: { message, from? } → { reply } (how my AI would answer; nothing is sent). */
export async function POST(req: Request) {
  return withUser(async (user) => {
    const body = await readJson(req);
    try {
      return json({ reply: await practice(user.id, body.message, body.from, body.fromId) });
    } catch (e) {
      if (e instanceof StandinError) return error(e.message, e.status);
      throw e;
    }
  });
}
