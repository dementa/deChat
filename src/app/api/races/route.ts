import { json, withUser } from "@/server/http";
import { races } from "@/server/race";

/** The games I'm in right now (for the Games tab). */
export async function GET() {
  return withUser((user) => json({ races: races.forUser(user.id), serverNow: Date.now() }));
}
