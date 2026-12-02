import { isMember, standinAllowed } from "@/server/chat";
import { error, json, readJson, withUser } from "@/server/http";
import { setPersona, setStandin, shareHistory, StandinError, standinSettings } from "@/server/standin";

/** My AI stand-in here: on, wait time, and my notes for it. */
export async function GET(_req: Request, ctx: RouteContext<"/api/conversations/[id]/standin">) {
  const { id } = await ctx.params;
  return withUser((user) => {
    if (!isMember(user.id, id) || !standinAllowed(user.id)) return error("Not available", 404);
    return json(standinSettings(user.id, id));
  });
}

/** Body: { on?, delaySecs?, persona?, history? } (history: my phone's decrypted copy of earlier messages here) */
export async function PUT(req: Request, ctx: RouteContext<"/api/conversations/[id]/standin">) {
  const { id } = await ctx.params;
  return withUser(async (user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    const body = await readJson(req);
    try {
      if (body.persona !== undefined) setPersona(user.id, body.persona);
      if (body.on !== undefined || body.delaySecs !== undefined)
        setStandin(user.id, id, {
          ...(body.on !== undefined ? { on: body.on === true } : {}),
          ...(body.delaySecs !== undefined ? { delaySecs: Number(body.delaySecs) } : {}),
        });
      if (body.history !== undefined) shareHistory(user.id, id, body.history);
      return json(standinSettings(user.id, id));
    } catch (e) {
      if (e instanceof StandinError) return error(e.message, e.status);
      throw e;
    }
  });
}
