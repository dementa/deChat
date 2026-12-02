import { standinAllowed } from "@/server/chat";
import { error, json, readJson, withUser } from "@/server/http";
import { forgetStyle, learnStyle, StandinError, styleOf } from "@/server/standin";

/** What my AI stand-in learned about how I text. */
export async function GET() {
  return withUser((user) => (standinAllowed(user.id) ? json({ style: styleOf(user.id) }) : error("Not available", 404)));
}

/** Body: { samples: string[] } — my own recent messages (my device reads them; friends' never sent). */
export async function POST(req: Request) {
  return withUser(async (user) => {
    try {
      return json({ style: await learnStyle(user.id, (await readJson(req)).samples) });
    } catch (e) {
      if (e instanceof StandinError) return error(e.message, e.status);
      throw e;
    }
  });
}

/** Forget it. */
export async function DELETE() {
  return withUser((user) => {
    if (!standinAllowed(user.id)) return error("Not available", 404);
    forgetStyle(user.id);
    return json({ style: null });
  });
}
