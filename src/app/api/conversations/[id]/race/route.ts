import { isMember, otherMember } from "@/server/chat";
import { blockReason, inCircle } from "@/server/circle";
import { error, json, readJson, withUser } from "@/server/http";
import { pushTo } from "@/server/push";
import { races } from "@/server/race";
import { hub } from "@/server/realtime";

type Ctx = RouteContext<"/api/conversations/[id]/race">;

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser((user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    return json({ race: races.get(id), serverNow: Date.now() });
  });
}

/** Last position relay per user, to cap how often runners are forwarded. */
const lastPos = new Map<string, number>();
/** Last push invite per chat: one a minute is plenty. */
const lastInvite = new Map<string, number>();

/**
 * Body: { action: "ready" } | { action: "here" } | { action: "leave" } | { action: "finish" } | { action: "next" }
 *     | { action: "end" } | { action: "invite" } | { action: "pos", p: [x, y, facing, dead] }
 */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser(async (user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    const other = otherMember(user.id, id);
    if (!other || !inCircle(user.id, other)) return error((other && blockReason(user.id, other)) || "You can only race people in your circle", 403);
    const body = await readJson(req);
    const reply = () => json({ race: races.get(id), serverNow: Date.now() });

    const invite = () => {
      hub.publish([other], { type: "raceInvite", conversationId: id, from: user.id });
      if (Date.now() - (lastInvite.get(id) ?? 0) < 60_000) return;
      lastInvite.set(id, Date.now());
      pushTo([other], () => ({
        title: user.name,
        body: "🏁 challenged you to a Trap Race",
        url: `/c/${id}/race`,
        tag: `race-${id}`,
      }));
    };

    switch (body.action) {
      case "pos": {
        const p = body.p;
        if (!Array.isArray(p) || p.length !== 4 || !p.every((n) => typeof n === "number" && Number.isFinite(n))) {
          return error("Bad position", 400);
        }
        const now = Date.now();
        if (now - (lastPos.get(user.id) ?? 0) < 40) return new Response(null, { status: 204 });
        lastPos.set(user.id, now);
        hub.publish([other], { type: "racePos", conversationId: id, userId: user.id, p: p as [number, number, number, number] });
        return new Response(null, { status: 204 });
      }
      case "ready": {
        const created = races.ready(id, user.id, other);
        const race = races.get(id);
        // A new challenge, a round they haven't joined, or they're ready but away: call them in.
        if (created || (race?.state === "waiting" && (!race.ready.includes(other) || !race.present.includes(other)))) invite();
        return reply();
      }
      case "here":
        races.here(id, user.id);
        return reply();
      case "invite":
        invite();
        return reply();
      case "leave":
        races.leave(id, user.id);
        return reply();
      case "finish": {
        const problem = races.finish(id, user.id);
        return problem ? error(problem, 409) : reply();
      }
      case "next":
        races.next(id, user.id);
        hub.publish([other], { type: "raceInvite", conversationId: id, from: user.id });
        return reply();
      case "end":
        races.end(id);
        return reply();
      default:
        return error("Unknown action", 400);
    }
  });
}
