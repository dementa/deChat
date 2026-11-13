import { getConversation } from "@/server/chat";
import { error, json, withUser } from "@/server/http";

export async function GET(_req: Request, ctx: RouteContext<"/api/conversations/[id]">) {
  const { id } = await ctx.params;
  return withUser((user) => {
    const conversation = getConversation(user.id, id);
    return conversation ? json({ conversation }) : error("Chat not found", 404);
  });
}
