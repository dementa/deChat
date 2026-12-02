import { standinAllowed } from "@/server/chat";
import { error, json, readJson, withUser } from "@/server/http";
import { myStandin, setStandinAll, StandinError } from "@/server/standin";

/** My AI stand-in across all chats: { all, needHistory, aiReady } (super-admin only). */
export async function GET() {
  return withUser((user) => (standinAllowed(user.id) ? json(myStandin(user.id)) : error("Not available", 404)));
}

/** Body: { all: boolean } */
export async function PUT(req: Request) {
  return withUser(async (user) => {
    try {
      setStandinAll(user.id, (await readJson(req)).all === true);
      return json(myStandin(user.id));
    } catch (e) {
      if (e instanceof StandinError) return error(e.message, e.status);
      throw e;
    }
  });
}
