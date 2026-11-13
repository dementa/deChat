import { editMessage, isMember, memberIds } from "@/server/chat";
import { error, json, readJson, withUser } from "@/server/http";
import { hub } from "@/server/realtime";
import { LIMITS } from "@/lib/types";

/** Edit the text of one of my messages. Body: { text } */
export async function PATCH(req: Request, ctx: RouteContext<"/api/conversations/[id]/messages/[messageId]">) {
  const { id, messageId } = await ctx.params;
  return withUser(async (user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    const text = String((await readJson(req)).text ?? "").trim();
    if (text.length > LIMITS.messageMax) return error(`Messages are limited to ${LIMITS.messageMax} characters`, 400);
    const result = editMessage(user.id, id, messageId, text);
    if ("error" in result) return error(result.error, 400);
    hub.publish(memberIds(id), { type: "messageEdited", message: result });
    return json({ message: result });
  });
}
