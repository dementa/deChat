import { markDelivered, memberIds } from "@/server/chat";
import { json, readJson, withUser } from "@/server/http";
import { hub } from "@/server/realtime";

/**
 * This device received messages: in one chat ({ conversationId }) or all of mine ({}).
 * Senders see ✓✓. Called by the app (and by the service worker when a notification arrives).
 */
export async function POST(req: Request) {
  return withUser(async (user) => {
    const body = await readJson(req);
    const id = typeof body.conversationId === "string" ? body.conversationId : undefined;
    const { at, conversations } = markDelivered(user.id, id);
    for (const c of conversations) hub.publish(memberIds(c), { type: "delivered", conversationId: c, userId: user.id, at });
    return json({ ok: true });
  });
}
