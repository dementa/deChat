import { deleteForEveryone, editMessage, hideForMe, isMember, isPlainChat, memberIds } from "@/server/chat";
import { deleteFileIfUnused } from "@/server/files";
import { track } from "@/server/analytics";
import { error, json, readJson, withUser } from "@/server/http";
import { hub } from "@/server/realtime";
import { allHaveKeys, checkEnvelope, KeyError } from "@/server/e2e";
import { LIMITS } from "@/lib/types";

/** Edit the text of one of my messages. Body: { text } */
export async function PATCH(req: Request, ctx: RouteContext<"/api/conversations/[id]/messages/[messageId]">) {
  const { id, messageId } = await ctx.params;
  return withUser(async (user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    const body = await readJson(req);
    const text = String(body.text ?? "").trim();
    if (text.length > LIMITS.messageMax) return error(`Messages are limited to ${LIMITS.messageMax} characters`, 400);
    let enc: string | null = null;
    try {
      enc = body.enc ? checkEnvelope(body.enc, user.id, memberIds(id)) : null;
    } catch (e) {
      if (e instanceof KeyError) return error(e.message, e.status);
      throw e;
    }
    if (!enc && !isPlainChat(id) && allHaveKeys(memberIds(id))) return error("This chat is end-to-end encrypted. Reload deChat to keep chatting.", 426);
    const result = editMessage(user.id, id, messageId, text, enc);
    if ("error" in result) return error(result.error, 400);
    hub.publish(memberIds(id), { type: "messageEdited", message: result });
    return json({ message: result });
  });
}

/**
 * Delete a message. ?for=me hides it from me (any message, all my devices);
 * ?for=everyone removes it for the whole chat (mine, within 48 hours; group creators: any).
 */
export async function DELETE(req: Request, ctx: RouteContext<"/api/conversations/[id]/messages/[messageId]">) {
  const { id, messageId } = await ctx.params;
  return withUser(async (user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    const scope = new URL(req.url).searchParams.get("for");
    if (scope === "me") {
      if (!hideForMe(user.id, id, messageId)) return error("Message not found", 404);
      // My other devices drop it too.
      hub.publish([user.id], { type: "messagesGone", conversationId: id, ids: [messageId] });
      track(user.id, "message", "delete_me");
      return json({ ok: true });
    }
    if (scope !== "everyone") return error("Say for=me or for=everyone", 400);
    const r = deleteForEveryone(user.id, id, messageId);
    if ("error" in r) return error(r.error, r.status);
    hub.publish(memberIds(id), { type: "messageDeleted", conversationId: id, id: messageId, at: r.at });
    if (r.fileId) await deleteFileIfUnused(r.fileId).catch(() => {});
    track(user.id, "message", "delete_everyone");
    return json({ ok: true, at: r.at });
  });
}
