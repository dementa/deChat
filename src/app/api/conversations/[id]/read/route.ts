import { isMember, markRead, memberIds } from "@/server/chat";
import { error, json, withUser } from "@/server/http";
import { hub } from "@/server/realtime";

export async function POST(_req: Request, ctx: RouteContext<"/api/conversations/[id]/read">) {
  const { id } = await ctx.params;
  return withUser((user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    const at = markRead(user.id, id);
    hub.publish(memberIds(id), { type: "read", conversationId: id, userId: user.id, at });
    return json({ at });
  });
}
