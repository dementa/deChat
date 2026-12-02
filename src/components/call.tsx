"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { uuid } from "@/lib/format";
import type { CallEnd, CallSignal, User } from "@/lib/types";
import { Avatar } from "./avatar";
import { api, nick, onServerEvent, useChatStore } from "./chat-store";
import { ChevronDown, PhoneIcon, VideoIcon } from "./icons";

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

type Status = "idle" | "outgoing" | "ringing" | "incoming" | "connecting" | "active" | "reconnecting" | "ended";

type CallState = {
  status: Status;
  callId: string | null;
  conversationId: string | null;
  peer: User | null;
  /** I placed the call. */
  outgoing: boolean;
  muted: boolean;
  minimized: boolean;
  startedAt: number | null;
  endText: string;
  /** It started as a video call. */
  video: boolean;
  /** My camera is on (and sent). */
  camera: boolean;
  /** Theirs is on. */
  remoteCamera: boolean;
  facing: "user" | "environment";
  /** This call can carry video (both apps support it). */
  canVideo: boolean;
  /** My camera, for the preview. */
  preview: MediaStream | null;
  /** What they send (audio plays separately). */
  remote: MediaStream | null;
};

const idle: CallState = {
  status: "idle",
  callId: null,
  conversationId: null,
  peer: null,
  outgoing: false,
  muted: false,
  minimized: false,
  startedAt: null,
  endText: "",
  video: false,
  camera: false,
  remoteCamera: false,
  facing: "user",
  canVideo: false,
  preview: null,
  remote: null,
};

export const useCall = create<CallState>(() => idle);
const set = (patch: Partial<CallState>) => useCall.setState(patch);
const get = () => useCall.getState();

/* ------------------------------------------------------------------ */
/* Engine (module level: one call at a time per device)                */
/* ------------------------------------------------------------------ */

let pc: RTCPeerConnection | null = null;
let local: MediaStream | null = null;
let remoteAudio: HTMLAudioElement | null = null;
let videoSender: RTCRtpSender | null = null;
let camTrack: MediaStreamTrack | null = null;
let remoteStream: MediaStream | null = null;
let pendingIce: RTCIceCandidateInit[] = [];
let incomingOffer: string | null = null;
let iceCache: { at: number; servers: RTCIceServer[] } | null = null;
let endTimer: number | undefined;
let recoverTimer: number | undefined;
let restarts = 0;
let wakeLock: { release: () => Promise<void> } | null = null;

/** Keep the screen on during a call (where the browser allows it). */
async function keepAwake(on: boolean) {
  try {
    if (on && !wakeLock && document.visibilityState === "visible") {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
      wakeLock = (await nav.wakeLock?.request("screen")) ?? null;
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    wakeLock = null;
  }
}

/**
 * The network dropped or changed (Wi-Fi ↔ mobile): find a new path without ending the call.
 * Only the caller sends the new offer, so the two phones never talk over each other.
 */
function scheduleRecover(callId: string, now: boolean) {
  window.clearTimeout(recoverTimer);
  recoverTimer = window.setTimeout(() => void recover(callId), now ? 0 : 2500);
}

async function recover(callId: string) {
  const conn = pc;
  if (!conn || get().callId !== callId || conn.connectionState === "connected") return;
  if (restarts >= 4) return hangUp("failed");
  restarts++;
  if (get().outgoing) {
    try {
      const offer = await conn.createOffer({ iceRestart: true });
      await conn.setLocalDescription(offer);
      await signal({ action: "reoffer", callId, sdp: offer.sdp });
    } catch {}
  }
  // Still not back after a while: try again (or give up after a few tries).
  recoverTimer = window.setTimeout(() => void recover(callId), 10_000);
}

const signal = (body: Record<string, unknown>) => api("/api/calls", { method: "POST", body: JSON.stringify(body) });

async function getIceServers() {
  if (iceCache && Date.now() - iceCache.at < 10 * 60_000) return iceCache.servers;
  const { iceServers } = await api<{ iceServers: RTCIceServer[] }>("/api/calls");
  iceCache = { at: Date.now(), servers: iceServers };
  return iceServers;
}

function audioOut() {
  if (!remoteAudio) {
    remoteAudio = new Audio();
    remoteAudio.autoplay = true;
    remoteAudio.setAttribute("playsinline", "");
  }
  return remoteAudio;
}

const AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const cameraConstraints = (facing: "user" | "environment"): MediaTrackConstraints => ({
  facingMode: facing,
  width: { ideal: 1280 },
  height: { ideal: 720 },
  frameRate: { ideal: 30, max: 30 },
});

async function getMic() {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: AUDIO });
  } catch {
    throw new Error("Allow microphone access to make calls");
  }
}

/** Open the camera. Returns null (and the call carries on as voice) when it isn't allowed or there isn't one. */
async function openCamera(facing: "user" | "environment") {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: cameraConstraints(facing) });
    return s.getVideoTracks()[0] ?? null;
  } catch {
    return null;
  }
}

function setCamTrack(track: MediaStreamTrack | null) {
  camTrack?.stop();
  camTrack = track;
  set({ camera: !!track, preview: track ? new MediaStream([track]) : null });
}

/** Tell the other phone whether to show my video. */
function announceCamera(callId: string) {
  signal({ action: "media", callId, camera: !!camTrack }).catch(() => {});
}

async function makePeer(callId: string, caller: boolean) {
  const conn = new RTCPeerConnection({ iceServers: await getIceServers() });
  local!.getAudioTracks().forEach((t) => conn.addTrack(t, local!));
  if (caller) {
    // Every call gets a video slot, so either person can turn their camera on later without reconnecting.
    const tr = conn.addTransceiver(camTrack ?? "video", { direction: "sendrecv", streams: [local!] });
    videoSender = tr.sender;
    set({ canVideo: true });
  }
  conn.onicecandidate = (e) => {
    if (e.candidate) signal({ action: "ice", callId, candidate: e.candidate.toJSON() }).catch(() => {});
  };
  conn.ontrack = (e) => {
    if (e.track.kind === "audio") {
      const a = audioOut();
      a.srcObject = new MediaStream([e.track]);
      a.play().catch(() => {});
      return;
    }
    remoteStream = new MediaStream([e.track]);
    set({ remote: remoteStream });
  };
  conn.onconnectionstatechange = () => {
    if (get().callId !== callId) return;
    const state = conn.connectionState;
    const { status, startedAt } = get();
    if (state === "connected") {
      ringtone.stop();
      restarts = 0;
      window.clearTimeout(recoverTimer);
      if (status !== "active") set({ status: "active", startedAt: startedAt ?? Date.now() });
      void capBitrate();
      void keepAwake(true);
    } else if (state === "disconnected" || state === "failed") {
      if (status === "active" || status === "reconnecting") {
        set({ status: "reconnecting" });
        scheduleRecover(callId, state === "failed");
      } else if (state === "failed") {
        hangUp("failed");
      }
    }
  };
  pc = conn;
  return conn;
}

/** Keep video smooth on mobile data: cap it around 1.2 Mbps (the browser adapts below that). */
async function capBitrate() {
  try {
    if (!videoSender) return;
    const p = videoSender.getParameters();
    if (!p.encodings?.length) p.encodings = [{}];
    p.encodings[0].maxBitrate = 1_200_000;
    await videoSender.setParameters(p);
  } catch {}
}

/** Callee: use the video slot the caller offered (older apps don't offer one). */
async function adoptVideoSlot(conn: RTCPeerConnection) {
  const tr = conn.getTransceivers().find((t) => t.receiver.track?.kind === "video" && t.currentDirection !== "stopped");
  if (!tr) {
    setCamTrack(null);
    set({ canVideo: false });
    return;
  }
  tr.direction = "sendrecv";
  videoSender = tr.sender;
  tr.sender.setStreams?.(local!);
  if (camTrack) await tr.sender.replaceTrack(camTrack);
  set({ canVideo: true });
}

async function flushIce() {
  const list = pendingIce;
  pendingIce = [];
  for (const c of list) await pc?.addIceCandidate(c).catch(() => {});
}

function cleanup() {
  ringtone.stop();
  window.clearTimeout(recoverTimer);
  restarts = 0;
  void keepAwake(false);
  pc?.close();
  pc = null;
  local?.getTracks().forEach((t) => t.stop());
  local = null;
  camTrack?.stop();
  camTrack = null;
  videoSender = null;
  remoteStream = null;
  if (remoteAudio) remoteAudio.srcObject = null;
  pendingIce = [];
  incomingOffer = null;
}

const END_TEXT: Record<CallEnd, string> = {
  hangup: "Call ended",
  declined: "Declined",
  missed: "No answer",
  busy: "On another call",
  failed: "Call failed",
  cancelled: "Call ended",
};

function finish(text: string) {
  cleanup();
  set({ status: "ended", endText: text, minimized: false, camera: false, preview: null, remote: null, remoteCamera: false });
  window.clearTimeout(endTimer);
  endTimer = window.setTimeout(() => get().status === "ended" && useCall.setState(idle), 1600);
}

/** Call someone (video: start with my camera on). Must run from a tap (microphone + audio playback need it). */
export async function startCall(conversationId: string, peer: User, opts: { video?: boolean } = {}) {
  if (get().status !== "idle" && get().status !== "ended") return;
  const callId = uuid();
  const video = !!opts.video;
  window.clearTimeout(endTimer);
  set({ ...idle, status: "outgoing", callId, conversationId, peer, outgoing: true, video });
  audioOut().play().catch(() => {}); // unlock playback inside the tap
  try {
    local = await getMic();
    if (video) setCamTrack(await openCamera("user"));
    if (get().callId !== callId) return cleanup();
    const conn = await makePeer(callId, true);
    const offer = await conn.createOffer();
    await conn.setLocalDescription(offer);
    await signal({ action: "invite", conversationId, callId, sdp: offer.sdp, video: !!camTrack });
  } catch (e) {
    if (get().callId !== callId) return;
    const msg = e instanceof Error ? e.message : "Call failed";
    finish(/another call/.test(msg) ? "On another call" : msg);
  }
}

/** Pick up. Must run from a tap. */
export async function acceptCall() {
  const { callId, status } = get();
  if (!callId || status !== "incoming" || !incomingOffer) return;
  ringtone.stop();
  set({ status: "connecting" });
  audioOut().play().catch(() => {});
  try {
    local = await getMic();
    // A video call: answer with my camera on too (I can turn it off on the call screen).
    if (get().video) setCamTrack(await openCamera("user"));
    const conn = await makePeer(callId, false);
    await conn.setRemoteDescription({ type: "offer", sdp: incomingOffer });
    await adoptVideoSlot(conn);
    await flushIce();
    const answer = await conn.createAnswer();
    await conn.setLocalDescription(answer);
    await signal({ action: "answer", callId, sdp: answer.sdp });
    announceCamera(callId);
  } catch (e) {
    signal({ action: "end", callId, reason: "failed" }).catch(() => {});
    finish(e instanceof Error ? e.message : "Call failed");
  }
}

export function declineCall() {
  const { callId } = get();
  if (callId) signal({ action: "end", callId, reason: "declined" }).catch(() => {});
  finish("Declined");
}

export function hangUp(reason: CallEnd = "hangup") {
  const { callId, status } = get();
  if (!callId) return;
  // Hanging up before they answer is "cancelled" (logged as a missed call for them).
  const r = reason === "hangup" && (status === "outgoing" || status === "ringing") ? "cancelled" : reason;
  signal({ action: "end", callId, reason: r }).catch(() => {});
  finish(END_TEXT[r]);
}

/** Turn my camera on or off mid-call (works in a voice call too). */
export async function toggleCamera() {
  const { callId, camera, facing, canVideo } = get();
  if (!callId || !videoSender || !canVideo) return;
  if (camera) {
    await videoSender.replaceTrack(null).catch(() => {});
    setCamTrack(null);
  } else {
    const track = await openCamera(facing);
    if (!track) return; // no camera, or not allowed
    if (get().callId !== callId) return track.stop();
    await videoSender.replaceTrack(track).catch(() => {});
    setCamTrack(track);
    void capBitrate();
  }
  announceCamera(callId);
}

/** Front ↔ back camera. */
export async function flipCamera() {
  const { callId, camera, facing } = get();
  if (!callId || !camera || !videoSender) return;
  const next = facing === "user" ? "environment" : "user";
  // Some phones can't open two cameras at once: let go of this one first.
  camTrack?.stop();
  const track = await openCamera(next);
  if (!track) {
    const back = await openCamera(facing);
    if (back) {
      await videoSender.replaceTrack(back).catch(() => {});
      setCamTrack(back);
    }
    return;
  }
  await videoSender.replaceTrack(track).catch(() => {});
  camTrack = null;
  setCamTrack(track);
  set({ facing: next });
}

export function toggleMute() {
  const muted = !get().muted;
  local?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  set({ muted });
}

async function onSignal(s: CallSignal) {
  const { callId, status } = get();
  switch (s.kind) {
    case "invite": {
      if (s.callId === callId) return; // the same invite again (a reconnect resent it)
      if (status !== "idle" && status !== "ended") {
        // Already on a call here: tell them.
        signal({ action: "end", callId: s.callId, reason: "busy" }).catch(() => {});
        return;
      }
      window.clearTimeout(endTimer);
      incomingOffer = s.sdp;
      set({
        ...idle,
        status: "incoming",
        callId: s.callId,
        conversationId: s.conversationId,
        peer: nick(s.from),
        video: !!s.video,
        remoteCamera: !!s.video,
      });
      ringtone.start("incoming");
      signal({ action: "ringing", callId: s.callId }).catch(() => {});
      return;
    }
    case "ringing":
      if (s.callId === callId && status === "outgoing") {
        set({ status: "ringing" });
        ringtone.start("ringback");
      }
      return;
    case "answer":
      if (s.callId !== callId || !pc || pc.signalingState !== "have-local-offer") return;
      ringtone.stop();
      set({ status: "connecting" });
      await pc.setRemoteDescription({ type: "answer", sdp: s.sdp }).catch(() => hangUp("failed"));
      await flushIce();
      announceCamera(s.callId);
      return;
    case "reoffer":
      // The caller is reconnecting after a network change: answer the new offer.
      if (s.callId !== callId || !pc) return;
      try {
        await pc.setRemoteDescription({ type: "offer", sdp: s.sdp });
        await flushIce();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await signal({ action: "reanswer", callId: s.callId, sdp: answer.sdp });
      } catch {}
      return;
    case "reanswer":
      if (s.callId !== callId || !pc || pc.signalingState !== "have-local-offer") return;
      await pc.setRemoteDescription({ type: "answer", sdp: s.sdp }).catch(() => {});
      await flushIce();
      return;
    case "ice":
      if (s.callId !== callId) return;
      if (pc?.remoteDescription) await pc.addIceCandidate(s.candidate).catch(() => {});
      else pendingIce.push(s.candidate);
      return;
    case "end":
      if (s.callId === callId && status !== "ended") finish(END_TEXT[s.reason]);
      return;
    case "media":
      if (s.callId === callId) set({ remoteCamera: s.camera });
      return;
  }
}

/* Ringtones, made with Web Audio (no files). The phone may keep them silent until the
   first tap; incoming calls also vibrate where supported. */
const ringtone = (() => {
  let ctx: AudioContext | null = null;
  let timer: number | undefined;
  const beep = (freqs: number[], ms: number) => {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const t = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.12, t + 0.03);
    gain.gain.setValueAtTime(0.12, t + ms / 1000 - 0.05);
    gain.gain.linearRampToValueAtTime(0, t + ms / 1000);
    gain.connect(ctx.destination);
    freqs.forEach((f) => {
      const o = ctx!.createOscillator();
      o.frequency.value = f;
      o.connect(gain);
      o.start(t);
      o.stop(t + ms / 1000);
    });
  };
  return {
    start(kind: "incoming" | "ringback") {
      this.stop();
      const once = () => {
        try {
          if (kind === "incoming") {
            beep([880, 1320], 350);
            window.setTimeout(() => beep([880, 1320], 350), 500);
            navigator.vibrate?.([400, 200, 400]);
          } else beep([440, 480], 1200);
        } catch {}
      };
      once();
      timer = window.setInterval(once, kind === "incoming" ? 2500 : 4000);
    },
    stop() {
      window.clearInterval(timer);
      navigator.vibrate?.(0);
    },
  };
})();

/* ------------------------------------------------------------------ */
/* Mount once (AppShell): listens for calls, resumes a ringing one     */
/* ------------------------------------------------------------------ */

export function CallLayer() {
  useEffect(() => {
    const off = onServerEvent((e) => {
      if (e.type === "call") void onSignal(e.signal);
    });
    // Opened from an "Incoming call" notification: it may still be ringing.
    api<{ incoming: Extract<CallSignal, { kind: "invite" }> | null }>("/api/calls")
      .then(({ incoming }) => incoming && onSignal(incoming))
      .catch(() => {});
    const bye = () => {
      const { callId, status } = get();
      if (callId && status !== "idle" && status !== "ended")
        navigator.sendBeacon?.("/api/calls", new Blob([JSON.stringify({ action: "end", callId, reason: "hangup" })], { type: "application/json" }));
    };
    window.addEventListener("pagehide", bye);
    // The screen lock is dropped when the app is hidden; take it again on return.
    const onVisible = () => get().status === "active" && void keepAwake(true);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      off();
      window.removeEventListener("pagehide", bye);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return (
    <>
      <CallScreen />
      <CallPill />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* UI                                                                  */
/* ------------------------------------------------------------------ */

function useCallClock(startedAt: number | null) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!startedAt) return;
    const tick = () => setNow(Date.now());
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [startedAt]);
  if (!startedAt || !now) return "0:00";
  const s = Math.max(0, Math.floor((now - startedAt) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const STATUS_TEXT: Partial<Record<Status, string>> = {
  outgoing: "Calling…",
  ringing: "Ringing…",
  incoming: "Incoming voice call",
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
};

/** A live camera feed. Video elements stay muted: call audio plays through its own element. */
function StreamVideo({ stream, mirror, className = "" }: { stream: MediaStream | null; mirror?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (v.srcObject !== stream) v.srcObject = stream;
    if (stream) v.play().catch(() => {});
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted className={`object-cover ${mirror ? "-scale-x-100" : ""} ${className}`} />;
}

function CallScreen() {
  const { status, peer, muted, minimized, startedAt, endText, video, camera, remoteCamera, facing, canVideo, preview, remote } = useCall();
  const online = useChatStore((s) => (peer ? s.online.has(peer.id) : false));
  const time = useCallClock(startedAt);
  const [hideControls, setHideControls] = useState(false);
  const show = status !== "idle" && !!peer && !minimized;
  const ringingHere = status === "incoming";
  const live = status === "active" || status === "reconnecting";
  const theirVideo = live && remoteCamera && !!remote;
  // Before they pick up, my own camera fills the screen (like a mirror).
  const myVideoFull = camera && !theirVideo;
  const pulsing = !myVideoFull && (status === "outgoing" || status === "ringing" || status === "incoming");
  const kind = video ? "video" : "voice";

  // With their video up, the buttons fade after a few seconds; tap anywhere to bring them back.
  useEffect(() => {
    if (!theirVideo || hideControls) return;
    const t = window.setTimeout(() => setHideControls(true), 5000);
    return () => window.clearTimeout(t);
  }, [theirVideo, hideControls]);
  const controlsHidden = theirVideo && hideControls;

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="call"
          role="dialog"
          aria-label={`${video ? "Video" : "Voice"} call with ${peer.name}`}
          className="keep-dark gradient-chat fixed inset-0 z-[80] flex flex-col items-center overflow-hidden text-white"
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 40 }}
          transition={{ type: "spring", stiffness: 380, damping: 36 }}
          onClick={() => theirVideo && setHideControls((h) => !h)}
        >
          {theirVideo ? (
            <StreamVideo stream={remote} className="absolute inset-0 h-full w-full bg-black" />
          ) : myVideoFull ? (
            <StreamVideo stream={preview} mirror={facing === "user"} className="absolute inset-0 h-full w-full bg-black" />
          ) : null}
          <div className={`absolute inset-0 transition ${theirVideo ? "bg-gradient-to-b from-black/40 via-transparent to-black/50" : "bg-black/35"}`} />

          {/* Me, small in the corner, once their video is up */}
          {theirVideo && camera && (
            <motion.div
              layout
              className="absolute right-4 top-[calc(max(env(safe-area-inset-top),16px)+52px)] z-10 h-40 w-28 overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/20 sm:h-48 sm:w-36"
            >
              <StreamVideo stream={preview} mirror={facing === "user"} className="h-full w-full" />
            </motion.div>
          )}

          <div
            className={`relative flex w-full items-center justify-between px-4 pt-[max(env(safe-area-inset-top),16px)] transition-opacity duration-300 ${controlsHidden ? "pointer-events-none opacity-0" : ""}`}
          >
            {status !== "incoming" && status !== "ended" ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  set({ minimized: true });
                }}
                aria-label="Minimize call"
                className="grid h-10 w-10 place-items-center rounded-full bg-white/10 ring-1 ring-white/15 backdrop-blur-md"
              >
                <ChevronDown className="h-5 w-5" />
              </button>
            ) : (
              <span />
            )}
            <span className="text-[12px] font-medium text-white/80">
              {theirVideo ? `${peer.name.split(" ")[0]} · ${status === "reconnecting" ? "Reconnecting…" : time}` : `deChat ${kind}`}
            </span>
            <span className="w-10" />
          </div>

          {theirVideo ? (
            <div className="flex-1" />
          ) : (
            <div className="relative flex flex-1 flex-col items-center justify-center px-6 text-center">
              {!myVideoFull && (
                <div className="relative grid place-items-center">
                  {pulsing &&
                    [0, 1].map((i) => (
                      <motion.span
                        key={i}
                        className="absolute h-[132px] w-[132px] rounded-full bg-white/20"
                        initial={{ scale: 1, opacity: 0.5 }}
                        animate={{ scale: 1.7, opacity: 0 }}
                        transition={{ duration: 2, repeat: Infinity, delay: i, ease: "easeOut" }}
                      />
                    ))}
                  <Avatar user={peer} size={132} className="rounded-full ring-4 ring-white/30" />
                </div>
              )}
              <p className={`${myVideoFull ? "" : "mt-7"} text-[30px] font-semibold leading-tight tracking-[-0.03em] drop-shadow`}>{peer.name}</p>
              <p className="mt-2 text-[15px] tabular-nums text-white/80 drop-shadow">
                {status === "active"
                  ? live && camera && !remoteCamera
                    ? `${time} · their camera is off`
                    : time
                  : status === "reconnecting"
                    ? `Reconnecting… · ${time}`
                    : status === "ended"
                      ? endText
                      : status === "incoming"
                        ? `Incoming ${kind} call`
                        : status === "outgoing" && !online
                          ? "Calling… (they may be offline)"
                          : STATUS_TEXT[status]}
              </p>
              {muted && live && <p className="mt-2 text-[12.5px] text-white/70">You&apos;re muted</p>}
            </div>
          )}

          <div
            onClick={(e) => e.stopPropagation()}
            className={`relative w-full px-6 pb-[max(env(safe-area-inset-bottom),36px)] transition-opacity duration-300 ${controlsHidden ? "pointer-events-none opacity-0" : ""}`}
          >
            {theirVideo && muted && <p className="mb-3 text-center text-[12.5px] text-white/80">You&apos;re muted</p>}
            {ringingHere ? (
              <div className="flex items-end justify-between px-4">
                <RoundButton label="Decline" onClick={declineCall} tone="red">
                  <PhoneIcon className="h-7 w-7 rotate-[135deg]" />
                </RoundButton>
                <RoundButton label="Accept" onClick={() => void acceptCall()} tone="green" pulse>
                  {video ? <VideoIcon className="h-7 w-7" /> : <PhoneIcon className="h-7 w-7" />}
                </RoundButton>
              </div>
            ) : status === "ended" ? (
              <div className="h-[92px]" />
            ) : (
              <div className="flex items-end justify-center gap-5 sm:gap-8">
                <RoundButton label={muted ? "Unmute" : "Mute"} onClick={toggleMute} tone={muted ? "white" : "glass"}>
                  <MicOffIcon off={muted} className="h-7 w-7" />
                </RoundButton>
                {(canVideo || !live) && (
                  <RoundButton label={camera ? "Camera off" : "Camera"} onClick={() => void toggleCamera()} tone={camera ? "white" : "glass"} disabled={!canVideo}>
                    <CameraOffIcon off={!camera} className="h-7 w-7" />
                  </RoundButton>
                )}
                {camera && (
                  <RoundButton label="Flip" onClick={() => void flipCamera()} tone="glass">
                    <FlipIcon className="h-7 w-7" />
                  </RoundButton>
                )}
                <RoundButton label="End" onClick={() => hangUp()} tone="red">
                  <PhoneIcon className="h-7 w-7 rotate-[135deg]" />
                </RoundButton>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function RoundButton({
  label,
  onClick,
  tone,
  pulse,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  tone: "red" | "green" | "glass" | "white";
  pulse?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const bg = {
    red: "bg-[#ff4d5e] text-white",
    green: "bg-[#2fd27a] text-white",
    glass: "bg-white/15 text-white ring-1 ring-white/20 backdrop-blur-md",
    white: "bg-white text-black",
  }[tone];
  return (
    <div className="flex flex-col items-center gap-2">
      <motion.button
        onClick={onClick}
        aria-label={label}
        disabled={disabled}
        whileTap={{ scale: 0.9 }}
        animate={pulse ? { scale: [1, 1.08, 1] } : undefined}
        transition={pulse ? { duration: 1.2, repeat: Infinity } : undefined}
        className={`grid h-16 w-16 place-items-center rounded-full shadow-xl shadow-black/30 disabled:opacity-40 sm:h-[72px] sm:w-[72px] ${bg}`}
      >
        {children}
      </motion.button>
      <span className="text-[12.5px] text-white/80">{label}</span>
    </div>
  );
}

/** While minimized: a green pill at the top; tap to go back to the call. */
function CallPill() {
  const { status, peer, minimized, startedAt } = useCall();
  const time = useCallClock(startedAt);
  const show = minimized && !!peer && status !== "idle" && status !== "ended";
  return (
    <AnimatePresence>
      {show && (
        <motion.button
          key="pill"
          onClick={() => set({ minimized: false })}
          initial={{ y: -40, opacity: 0, x: "-50%" }}
          animate={{ y: 0, opacity: 1, x: "-50%" }}
          exit={{ y: -40, opacity: 0, x: "-50%" }}
          className="fixed left-1/2 top-[max(env(safe-area-inset-top),10px)] z-[75] flex items-center gap-2 rounded-full bg-[#2fd27a] py-1.5 pl-1.5 pr-4 text-[13px] font-semibold text-black shadow-lg shadow-black/30"
        >
          <Avatar user={peer} size={26} />
          <span className="max-w-[40vw] truncate">{peer.name.split(" ")[0]}</span>
          <span className="tabular-nums">{status === "active" ? time : STATUS_TEXT[status]}</span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}

const CameraOffIcon = ({ off, ...p }: React.SVGProps<SVGSVGElement> & { off: boolean }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
    <rect x="3" y="6.5" width="12.5" height="11" rx="2.5" />
    <path d="M15.5 10.5l5-3v9l-5-3" />
    {off && <path d="M3 3.5l17 17" />}
  </svg>
);

const FlipIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
    <path d="M4 8h10.5a5.5 5.5 0 0 1 0 11H8" />
    <path d="M7 5L4 8l3 3" />
    <path d="M20 16H9.5" opacity="0" />
  </svg>
);

const MicOffIcon = ({ off, ...p }: React.SVGProps<SVGSVGElement> & { off: boolean }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
    {off && <path d="M4 4l16 16" />}
  </svg>
);
