import { block, getCircle, inCircle, unblock } from "@/server/circle";
import { db } from "@/server/db";
import { error, json, readJson, withUser } from "@/server/http";
import { hub } from "@/server/realtime";

async function target(req: Request, meId: string) {
  const { userId } = await readJson(req);
  if (typeof userId !== "string" || userId === meId) return null;
  return db.prepare("SELECT 1 FROM users WHERE id = ?").get(userId) ? userId : null;
}

/** Refresh my lists; hide or restore presence and statuses on both sides. The other person gets no "circle" event. */
function notify(me: string, other: string) {
  const linked = inCircle(me, other);
  hub.publish([me], { type: "circle" });
  hub.publish([me], { type: "presence", userId: other, online: linked && hub.isOnline(other) });
  hub.publish([other], { type: "presence", userId: me, online: linked && hub.isOnline(me) });
  hub.publish([me, other], { type: "stories" });
}

/** Block someone: they can't message, call or see my status, online or profile updates. */
export async function POST(req: Request) {
  return withUser(async (user) => {
    const other = await target(req, user.id);
    if (!other) return error("Person not found", 404);
    block(user.id, other);
    notify(user.id, other);
    return json(getCircle(user.id));
  });
}

/** Unblock: whatever was there before (circle, chats) comes back. */
export async function DELETE(req: Request) {
  return withUser(async (user) => {
    const other = await target(req, user.id);
    if (!other) return error("Person not found", 404);
    unblock(user.id, other);
    notify(user.id, other);
    return json(getCircle(user.id));
  });
}
