import { isMember, otherMember } from "@/server/chat";
import { calls, iceServers } from "@/server/calls";
import { blockReason, inCircle } from "@/server/circle";
import { error, json, readJson, withUser } from "@/server/http";
import type { CallEnd } from "@/lib/types";

/** ICE servers for this user, and any call ringing for them right now. */
export async function GET() {
  return withUser((user) => json({ iceServers: iceServers(user.id), incoming: calls.ringingFor(user.id) }));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SDP_MAX = 40_000; // video adds codec lines
const ENDS: CallEnd[] = ["hangup", "declined", "failed", "cancelled", "busy"];

/**
 * Body: { action: "invite", conversationId, callId, sdp } | { action: "ringing" | "end", callId, reason? }
 *     | { action: "answer", callId, sdp } | { action: "ice", callId, candidate }
 */
export async function POST(req: Request) {
  return withUser(async (user) => {
    const body = await readJson(req);
    const callId = String(body.callId ?? "");
    if (!UUID_RE.test(callId)) return error("Bad call id", 400);

    switch (body.action) {
      case "invite": {
        const conversationId = String(body.conversationId ?? "");
        const sdp = String(body.sdp ?? "");
        if (!isMember(user.id, conversationId)) return error("Chat not found", 404);
        const other = otherMember(user.id, conversationId);
        if (!other || !inCircle(user.id, other)) return error((other && blockReason(user.id, other)) || "You can only call people in your circle", 403);
        if (!sdp || sdp.length > SDP_MAX) return error("Bad call offer", 400);
        const result = calls.invite(user, other, conversationId, callId, sdp, body.video === true);
        return result === "busy" ? error("They're on another call", 409) : json({ ok: true });
      }
      case "ringing":
        calls.ringing(callId, user.id);
        return json({ ok: true });
      case "answer": {
        const sdp = String(body.sdp ?? "");
        if (!sdp || sdp.length > SDP_MAX) return error("Bad answer", 400);
        return calls.answer(callId, user.id, sdp) ? json({ ok: true }) : error("That call has ended", 410);
      }
      case "reoffer":
      case "reanswer": {
        const sdp = String(body.sdp ?? "");
        if (!sdp || sdp.length > SDP_MAX) return error("Bad offer", 400);
        return calls.renegotiate(callId, user.id, body.action, sdp) ? json({ ok: true }) : error("That call has ended", 410);
      }
      case "ice": {
        const c = body.candidate as { candidate?: unknown; sdpMid?: unknown; sdpMLineIndex?: unknown } | undefined;
        if (!c || typeof c.candidate !== "string" || c.candidate.length > 2000) return error("Bad candidate", 400);
        calls.ice(callId, user.id, {
          candidate: c.candidate,
          sdpMid: typeof c.sdpMid === "string" ? c.sdpMid : null,
          sdpMLineIndex: typeof c.sdpMLineIndex === "number" ? c.sdpMLineIndex : null,
        });
        return json({ ok: true });
      }
      case "media":
        calls.media(callId, user.id, body.camera === true);
        return json({ ok: true });
      case "end": {
        const reason = ENDS.includes(body.reason as CallEnd) ? (body.reason as CallEnd) : "hangup";
        calls.end(callId, user.id, reason);
        return json({ ok: true });
      }
      default:
        return error("Unknown action", 400);
    }
  });
}
