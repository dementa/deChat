import { getMessage, isMember, memberIds, myPlainMessages, sealOldMessages } from "@/server/chat";
import { allHaveKeys, checkEnvelope, KeyError } from "@/server/e2e";
import { claimableFile, deleteFileIfUnused } from "@/server/files";
import { error, json, readJson, withUser } from "@/server/http";
import { hub } from "@/server/realtime";

/** My readable old messages in this chat (a batch), to seal on my phone. */
export async function GET(_req: Request, ctx: RouteContext<"/api/conversations/[id]/seal">) {
  const { id } = await ctx.params;
  return withUser((user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    if (!allHaveKeys(memberIds(id))) return json({ messages: [], ready: false });
    return json({ messages: myPlainMessages(user.id, id, 100), ready: true });
  });
}

/** Body: { items: [{ id, enc, fileId? }] } — my old messages, sealed (fileId: the re-uploaded encrypted copy). */
export async function POST(req: Request, ctx: RouteContext<"/api/conversations/[id]/seal">) {
  const { id } = await ctx.params;
  return withUser(async (user) => {
    if (!isMember(user.id, id)) return error("Chat not found", 404);
    const members = memberIds(id);
    const raw = (await readJson(req)).items;
    if (!Array.isArray(raw) || raw.length > 100) return error("Bad batch", 400);
    const items: { id: string; enc: string; fileId: string | null; oldFile: string | null }[] = [];
    try {
      for (const it of raw as { id?: unknown; enc?: unknown; fileId?: unknown }[]) {
        if (typeof it?.id !== "string") continue;
        const m = getMessage(it.id);
        if (!m || m.conversationId !== id || m.senderId !== user.id) continue;
        const fileId = typeof it.fileId === "string" && claimableFile(it.fileId, user.id, id) ? it.fileId : null;
        // Already sealed: only to swap in an encrypted copy of its still-readable file.
        if (m.enc && !(fileId && m.file && !m.file.encrypted)) continue;
        items.push({ id: it.id, enc: checkEnvelope(it.enc, user.id, members), fileId, oldFile: fileId ? (m.file?.id ?? null) : null });
      }
    } catch (e) {
      if (e instanceof KeyError) return error(e.message, e.status);
      throw e;
    }
    const done = sealOldMessages(user.id, id, items);
    // The readable copies of re-uploaded files go (unless still used elsewhere).
    for (const it of items) if (it.oldFile && it.oldFile !== it.fileId) await deleteFileIfUnused(it.oldFile);
    for (const it of items) {
      const message = getMessage(it.id);
      if (message) hub.publish(members, { type: "messageEdited", message });
    }
    return json({ done });
  });
}
