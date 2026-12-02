import { standinAllowed } from "@/server/chat";
import { error, json, readJson, withUser } from "@/server/http";
import { setTraining, StandinError, training } from "@/server/standin";

/** What I've taught my AI stand-in: { persona, facts, examples, style, aiReady }. */
export async function GET() {
  return withUser((user) => (standinAllowed(user.id) ? json(training(user.id)) : error("Not available", 404)));
}

/** Body: { persona?, facts?, examples? } */
export async function PUT(req: Request) {
  return withUser(async (user) => {
    try {
      return json(setTraining(user.id, await readJson(req)));
    } catch (e) {
      if (e instanceof StandinError) return error(e.message, e.status);
      throw e;
    }
  });
}
