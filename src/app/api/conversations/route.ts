import { db } from "@/server/db";
import { inCircle } from "@/server/circle";
import { getConversation, listConversations, openDirectConversation } from "@/server/chat";
import { error, json, readJson, withUser } from "@/server/http";

export async function GET() {
  return withUser((user) => json({ conversations: listConversations(user.id) }));
}

/** Open (or reuse) a 1:1 chat with another user. */
export async function POST(req: Request) {
  return withUser(async (user) => {
    const { userId } = await readJson(req);
    if (typeof userId !== "string" || userId === user.id) return error("Pick someone to chat with", 400);
    if (!db.prepare("SELECT 1 FROM users WHERE id = ?").get(userId)) return error("User not found", 404);
    if (!inCircle(user.id, userId)) return error("Add them to your circle first", 403);

    const { id } = openDirectConversation(user.id, userId);
    return json({ conversation: getConversation(user.id, id) });
  });
}
