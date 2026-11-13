import { db } from "@/server/db";
import { duets } from "@/server/duet";
import { json, withUser } from "@/server/http";

/** Every live Duet in my chats, so the chat list can show who's listening or watching. */
export async function GET() {
  return withUser((user) => {
    const ids = (db.prepare("SELECT conversation_id AS id FROM members WHERE user_id = ?").all(user.id) as { id: string }[]).map((r) => r.id);
    return json({ duets: duets.forConversations(ids), serverNow: Date.now() });
  });
}
