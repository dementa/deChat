import { createMessage, getConversation, isMember, memberIds, setDisappearing, setMute } from "@/server/chat";
import { error, json, readJson, withUser } from "@/server/http";
import { hub } from "@/server/realtime";
import { DISAPPEAR_OPTIONS, NOTE_PREFIX } from "@/lib/types";

export async function GET(_req: Request, ctx: RouteContext<"/api/conversations/[id]">) {
  const { id } = await ctx.params;
  return withUser((user) => {
    const conversation = getConversation(user.id, id);
    return conversation ? json({ conversation }) : error("Chat not found", 404);
  });
}

/**
 * Chat settings. Body: { muteUntil?: ms timestamp | -1 (always) | 0 (unmute) } — just for me;
 * { disappearSecs?: 0 | 86400 | 604800 | 7776000 } — for everyone in the chat (leaves a note).
 */
export async function PATCH(req: Request, ctx: RouteContext<"/api/conversations/[id]">) {
  const { id } = await ctx.params;
  return withUser(async (user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    const body = await readJson(req);
    if (body.muteUntil !== undefined) {
      const until = Number(body.muteUntil);
      if (!(until === 0 || until === -1 || (Number.isFinite(until) && until > Date.now() && until < Date.now() + 400 * 86_400_000)))
        return error("Bad mute time", 400);
      setMute(user.id, id, until);
      hub.publish([user.id], { type: "chatSettings", conversationId: id });
    }
    if (body.disappearSecs !== undefined) {
      const opt = DISAPPEAR_OPTIONS.find((o) => o.secs === Number(body.disappearSecs));
      if (!opt) return error("Bad timer", 400);
      setDisappearing(id, opt.secs);
      const who = user.name.split(" ")[0];
      const note = createMessage(
        user.id,
        id,
        opt.secs ? `${NOTE_PREFIX}${who} turned on disappearing messages. New messages will disappear after ${opt.label}.` : `${NOTE_PREFIX}${who} turned off disappearing messages.`,
      );
      const members = memberIds(id);
      hub.publish(members, { type: "message", message: note });
      hub.publish(members, { type: "chatSettings", conversationId: id });
    }
    return json({ conversation: getConversation(user.id, id) });
  });
}
