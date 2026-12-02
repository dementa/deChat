import "server-only";
import { createHmac } from "node:crypto";
import { clock } from "@/lib/format";
import { CALL_PREFIX, type CallEnd, type CallSignal, type User } from "@/lib/types";
import { createMessage, memberIds } from "./chat";
import { pushTo } from "./push";
import { hub } from "./realtime";
import { track } from "./analytics";

/**
 * Calls (1:1, WebRTC), voice or video. Audio and video flow directly between the two phones; the
 * server only relays setup messages, rings for a while, and logs the call in the chat.
 * State lives in memory: a restart drops calls in progress (the audio itself may
 * carry on until someone hangs up).
 */

const RING_MS = 45_000;

type Call = {
  id: string;
  conversationId: string;
  caller: User;
  calleeId: string;
  offer: string;
  video: boolean;
  answeredAt: number | null;
  timer: ReturnType<typeof setTimeout>;
};

class Calls {
  private byId = new Map<string, Call>();
  private byUser = new Map<string, string>();

  private send(userId: string, signal: CallSignal) {
    hub.publish([userId], { type: "call", signal });
  }

  /** Returns "busy" when the person is already on a call. */
  invite(caller: User, calleeId: string, conversationId: string, callId: string, sdp: string, video = false): "ok" | "busy" {
    if (this.byUser.has(caller.id)) {
      // A stale call of mine (e.g. the page was reloaded mid-call): close it first.
      const old = this.byId.get(this.byUser.get(caller.id)!);
      if (old) this.end(old.id, caller.id, old.answeredAt ? "hangup" : "cancelled");
    }
    if (this.byUser.has(calleeId)) {
      this.log({ conversationId, caller, answeredAt: null, video }, "busy");
      return "busy";
    }
    const call: Call = {
      id: callId,
      conversationId,
      caller,
      calleeId,
      offer: sdp,
      video,
      answeredAt: null,
      timer: setTimeout(() => this.end(callId, null, "missed"), RING_MS),
    };
    this.byId.set(callId, call);
    this.byUser.set(caller.id, callId);
    this.byUser.set(calleeId, callId);
    this.send(calleeId, { kind: "invite", callId, conversationId, from: caller, sdp, video });
    pushTo([calleeId], () => ({
      title: caller.name,
      body: video ? "📹 Incoming video call" : "📞 Incoming voice call",
      url: `/c/${conversationId}`,
      tag: `call-${callId}`,
    }));
    return "ok";
  }

  /** The other person in a call, if `userId` is part of it. */
  private peer(call: Call, userId: string) {
    if (userId === call.caller.id) return call.calleeId;
    if (userId === call.calleeId) return call.caller.id;
    return null;
  }

  ringing(callId: string, userId: string) {
    const call = this.byId.get(callId);
    if (call && userId === call.calleeId) this.send(call.caller.id, { kind: "ringing", callId });
  }

  answer(callId: string, userId: string, sdp: string) {
    const call = this.byId.get(callId);
    if (!call || userId !== call.calleeId || call.answeredAt) return false;
    clearTimeout(call.timer);
    call.answeredAt = Date.now();
    this.send(call.caller.id, { kind: "answer", callId, sdp });
    return true;
  }

  /** Relay a mid-call reconnect offer/answer between the two people in an answered call. */
  renegotiate(callId: string, userId: string, kind: "reoffer" | "reanswer", sdp: string) {
    const call = this.byId.get(callId);
    const to = call?.answeredAt ? this.peer(call, userId) : null;
    if (to) this.send(to, { kind, callId, sdp });
    return !!to;
  }

  /** Tell the other person my camera went on or off. */
  media(callId: string, userId: string, camera: boolean) {
    const call = this.byId.get(callId);
    const to = call && this.peer(call, userId);
    if (to) this.send(to, { kind: "media", callId, camera });
  }

  ice(callId: string, userId: string, candidate: Extract<CallSignal, { kind: "ice" }>["candidate"]) {
    const call = this.byId.get(callId);
    const to = call && this.peer(call, userId);
    if (to) this.send(to, { kind: "ice", callId, candidate });
  }

  /** `userId` null = the server ended it (nobody answered). */
  end(callId: string, userId: string | null, reason: CallEnd) {
    const call = this.byId.get(callId);
    if (!call || (userId && !this.peer(call, userId))) return;
    clearTimeout(call.timer);
    this.byId.delete(callId);
    this.byUser.delete(call.caller.id);
    this.byUser.delete(call.calleeId);
    // A caller hanging up before an answer is a missed call for the other person.
    const final: CallEnd = !call.answeredAt && reason === "cancelled" ? "missed" : reason;
    for (const id of [call.caller.id, call.calleeId]) this.send(id, { kind: "end", callId, reason: final });
    this.log(call, final);
    if (final === "missed") {
      pushTo([call.calleeId], () => ({
        title: call.caller.name,
        body: call.video ? "📹 Missed video call" : "📞 Missed voice call",
        url: `/c/${call.conversationId}`,
        tag: `call-${callId}`,
      }));
    }
  }

  /** An incoming call still ringing for this user (to resume after opening the app from a notification). */
  ringingFor(userId: string): Extract<CallSignal, { kind: "invite" }> | null {
    const id = this.byUser.get(userId);
    const call = id ? this.byId.get(id) : undefined;
    if (!call || call.calleeId !== userId || call.answeredAt) return null;
    return { kind: "invite", callId: call.id, conversationId: call.conversationId, from: call.caller, sdp: call.offer, video: call.video };
  }

  /** Leave a note in the chat, sent as the caller. */
  private log(call: Pick<Call, "conversationId" | "caller" | "answeredAt" | "video">, reason: CallEnd) {
    const kind = call.video ? "video" : "voice";
    track(call.caller.id, "call", kind, call.answeredAt ? (Date.now() - call.answeredAt) / 1000 : null, {
      outcome: call.answeredAt ? "answered" : reason,
    });
    const text = call.answeredAt
      ? `${CALL_PREFIX}${call.video ? "Video" : "Voice"} call · ${clock((Date.now() - call.answeredAt) / 1000)}`
        : reason === "declined"
          ? `${CALL_PREFIX}Declined ${kind} call`
          : reason === "failed"
            ? `${CALL_PREFIX}Call failed`
            : `${CALL_PREFIX}Missed ${kind} call`;
    const message = createMessage(call.caller.id, call.conversationId, text);
    hub.publish(memberIds(call.conversationId), { type: "message", message });
  }
}

const g = globalThis as unknown as { __dechatCalls?: Calls };
export const calls = (g.__dechatCalls ??= new Calls());

/**
 * STUN finds each phone's public address. Many mobile networks also need a TURN relay;
 * set TURN_URLS (comma-separated) plus TURN_SECRET (coturn "static-auth-secret") or
 * TURN_USERNAME/TURN_CREDENTIAL in the server environment.
 */
export function iceServers(userId: string): RTCIceServerLike[] {
  const servers: RTCIceServerLike[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];
  const urls = process.env.TURN_URLS?.split(",").map((u) => u.trim()).filter(Boolean);
  if (urls?.length) {
    if (process.env.TURN_SECRET) {
      // coturn REST credentials: valid for 12 hours.
      const username = `${Math.floor(Date.now() / 1000) + 12 * 3600}:${userId}`;
      const credential = createHmac("sha1", process.env.TURN_SECRET).update(username).digest("base64");
      servers.push({ urls, username, credential });
    } else if (process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
      servers.push({ urls, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
    }
  }
  return servers;
}

type RTCIceServerLike = { urls: string[]; username?: string; credential?: string };
