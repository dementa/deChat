import { getMessage, memberIds } from "@/server/chat";
import { openViewOnce } from "@/server/files";
import { error, json, withUser } from "@/server/http";
import { hub } from "@/server/realtime";

/** I opened this view-once photo/video: it can't be opened again (and the sender sees "Opened"). */
export async function POST(_req: Request, ctx: RouteContext<"/api/conversations/[id]/messages/[messageId]/open">) {
  const { id, messageId } = await ctx.params;
  return withUser(async (user) => {
    if (!(await openViewOnce(user.id, id, messageId))) return error("Not available", 404);
    const message = getMessage(messageId);
    if (message) hub.publish(memberIds(id), { type: "messageEdited", message });
    return json({ message });
  });
}
