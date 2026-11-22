import { isMember, isRoom, memberIds } from "@/server/chat";
import { inCircle } from "@/server/circle";
import { error, withUser } from "@/server/http";
import { hub } from "@/server/realtime";

export async function POST(_req: Request, ctx: RouteContext<"/api/conversations/[id]/typing">) {
  const { id } = await ctx.params;
  return withUser((user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    const group = isRoom(id);
    const others = memberIds(id).filter((m) => m !== user.id && (group || inCircle(user.id, m)));
    hub.publish(others, { type: "typing", conversationId: id, userId: user.id });
    return new Response(null, { status: 204 });
  });
}
