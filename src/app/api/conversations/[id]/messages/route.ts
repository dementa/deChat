import { createMessage, isPlainChat, mutedIn, groupName, isMember, listMessages, memberIds, otherMember, alreadySent } from "@/server/chat";
import { blockReason, inCircle } from "@/server/circle";
import { claimableFile } from "@/server/files";
import { getSticker } from "@/server/stickers";
import { error, json, readJson, withUser } from "@/server/http";
import { hub } from "@/server/realtime";
import { allHaveKeys, checkEnvelope, KeyError } from "@/server/e2e";
import { pushTo } from "@/server/push";
import { previewText } from "@/lib/format";
import { LIMITS } from "@/lib/types";

type Ctx = RouteContext<"/api/conversations/[id]/messages">;

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser((user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    return json({ messages: listMessages(id, 300, user.id) });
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
      if (!other || !inCircle(user.id, other)) return error((other && blockReason(user.id, other)) || "You can only message people in your circle", 403);
      others = [other];
    }
    const body = await readJson(req);
    const members = memberIds(id);
    let enc: string | null = null;
    try {
      enc = body.enc ? checkEnvelope(body.enc, user.id, members) : null;
    } catch (e) {
      if (e instanceof KeyError) return json({ error: e.message, ...e.extra }, e.status);
      throw e;
    }
    const text = enc ? "" : String(body.text ?? "").trim();
    const file = body.fileId ? claimableFile(body.fileId, user.id, id) : null;
    if (body.fileId && !file) return error("Attachment not found", 400);
    const found = body.sticker ? getSticker(body.sticker) : null;
    if (body.sticker && !found) return error("Sticker not found", 400);
    const sticker = found ? { id: found.id, kind: found.kind, url: found.url, width: found.width, height: found.height } : null;
    if (!text && !file && !sticker && !enc) return error("Message is empty", 400);
    // Everyone here has set up encryption: readable messages aren't accepted any more (an old app open somewhere).
    if (!enc && !sticker && !isPlainChat(id) && allHaveKeys(members)) return error("This chat is end-to-end encrypted. Reload deChat to keep chatting.", 426);
    if (text.length > LIMITS.messageMax) return error(`Messages are limited to ${LIMITS.messageMax} characters`, 400);

    // A retry of a message that already got through: answer with it, don't post it twice.
    const sent = alreadySent(body.id, user.id, id);
    if (sent) return json({ message: sent }, 200);

    // A sticker is the whole message: no text or attachment with it.
    const message = sticker
      ? createMessage(user.id, id, "", body.id, null, body.replyTo, sticker)
      : createMessage(user.id, id, text, body.id, file, body.replyTo, null, body.viewOnce === true && !!file && /^(image|video)\//.test(file.type), enc);
    hub.publish(memberIds(id), { type: "message", message });
    const sealed = enc ? (JSON.parse(enc) as { sp: string; pv?: { i: string; c: string }; k: Record<string, { i: string; k: string }> }) : null;
    const prefix = group !== null ? `${user.name.split(" ")[0]}: ` : "";
    const muted = mutedIn(id, others);
    pushTo(others.filter((u) => !muted.has(u)), (uid) => ({
      title: group ?? user.name,
      // Sealed: the phone opens the preview itself; this is only the fallback.
      body: (prefix + (sealed ? (message.file ? previewText({ ...message, text: "" }) : "New message") : previewText(message))).slice(0, 180),
      url: `/c/${id}`,
      tag: `chat-${id}`,
      ...(sealed?.pv && sealed.k[uid] ? { e2e: { sp: sealed.sp, pv: sealed.pv, k: sealed.k[uid], prefix } } : {}),
    }));
    return json({ message }, 201);
  });
}
