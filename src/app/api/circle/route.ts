import { db } from "@/server/db";
import { addToCircle, getCircle, iBlocked, inCircle, relation, removeFromCircle } from "@/server/circle";
import { error, json, readJson, withUser } from "@/server/http";
import { hub } from "@/server/realtime";
import { pushTo } from "@/server/push";

export async function GET() {
  return withUser((user) => json(getCircle(user.id)));
}

async function target(req: Request, meId: string) {
  const { userId } = await readJson(req);
  if (typeof userId !== "string" || userId === meId) return null;
  return db.prepare("SELECT 1 FROM users WHERE id = ?").get(userId) ? userId : null;
}

/** Tell both people their circle changed, and share presence if they're now connected. */
function notify(a: string, b: string) {
  hub.publish([a, b], { type: "circle" });
  const linked = inCircle(a, b);
  for (const [viewer, subject] of [[a, b], [b, a]]) {
    hub.publish([viewer], { type: "presence", userId: subject, online: linked && hub.isOnline(subject) });
  }
}

/** Ask someone to join your circle, or accept their request. */
export async function POST(req: Request) {
  return withUser(async (user) => {
    const other = await target(req, user.id);
    if (!other) return error("Person not found", 404);
    if (iBlocked(user.id, other)) return error("You blocked this person. Unblock them first.", 403);
    const result = addToCircle(user.id, other);
    // If they blocked me, the request is stored but they don't hear about it.
    if (iBlocked(other, user.id)) {
      hub.publish([user.id], { type: "circle" });
      return json({ relation: result });
    }
    notify(user.id, other);
    if (result === "outgoing") {
      pushTo([other], () => ({ title: user.name, body: "wants to join your circle", url: "/", tag: `circle-${user.id}` }));
    } else if (result === "circle") {
      pushTo([other], () => ({ title: user.name, body: "accepted your request. Say hi 👋", url: "/", tag: `circle-${user.id}` }));
    }
    return json({ relation: result });
  });
}

/** Decline a request, cancel yours, or remove someone from your circle. */
export async function DELETE(req: Request) {
  return withUser(async (user) => {
    const other = await target(req, user.id);
    if (!other) return error("Person not found", 404);
    if (relation(user.id, other) !== "none") {
      removeFromCircle(user.id, other);
      notify(user.id, other);
    }
    return json({ relation: "none" });
  });
}
