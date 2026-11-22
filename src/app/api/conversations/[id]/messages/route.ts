import { createMessage, groupName, isMember, listMessages, memberIds, otherMember } from "@/server/chat";
import { inCircle } from "@/server/circle";
import { claimableFile } from "@/server/files";
import { getSticker } from "@/server/stickers";
import { error, json, readJson, withUser } from "@/server/http";
import { hub } from "@/server/realtime";
import { pushTo } from "@/server/push";
import { previewText } from "@/lib/format";
import { LIMITS } from "@/lib/types";

type Ctx = RouteContext<"/api/conversations/[id]/messages">;

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser((user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    return json({ messages: listMessages(id) });
  });
}

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser(async (user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    // A group: everyone else in it. A 1:1 chat: the other person, who must be in my circle.
    const group = groupName(id);
    let others: string[];
    if (group !== null) others = memberIds(id).filter((m) => m !== user.id);
    else {
      const other = otherMember(user.id, id);
      if (!other || !inCircle(user.id, other)) return error("You can only message people in your circle", 403);
      others = [other];
    }
    const body = await readJson(req);
    const text = String(body.text ?? "").trim();
    const file = body.fileId ? claimableFile(body.fileId, user.id, id) : null;
    if (body.fileId && !file) return error("Attachment not found", 400);
    const found = body.sticker ? getSticker(body.sticker) : null;
    if (body.sticker && !found) return error("Sticker not found", 400);
    const sticker = found ? { id: found.id, kind: found.kind, url: found.url, width: found.width, height: found.height } : null;
    if (!text && !file && !sticker) return error("Message is empty", 400);
    if (text.length > LIMITS.messageMax) return error(`Messages are limited to ${LIMITS.messageMax} characters`, 400);

    // A sticker is the whole message: no text or attachment with it.
    const message = sticker
      ? createMessage(user.id, id, "", body.id, null, body.replyTo, sticker)
      : createMessage(user.id, id, text, body.id, file, body.replyTo);
    hub.publish(memberIds(id), { type: "message", message });
    pushTo(others, () => ({
      title: group ?? user.name,
      body: (group !== null ? `${user.name.split(" ")[0]}: ${previewText(message)}` : previewText(message)).slice(0, 180),
      url: `/c/${id}`,
      tag: `chat-${id}`,
    }));
    return json({ message }, 201);
  });
}
