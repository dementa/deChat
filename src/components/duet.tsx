"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useDuetPlayer, useHome } from "./stores";
import { onServerEvent, useChat, useChatStore } from "./chat-store";
import { getYt, setYtScreen, setYtVisible, type YtMedia } from "./youtube";
import { Avatar } from "./avatar";
import { RaceInviteBanner } from "./race-page";
import { CloseIcon, HeadphonesIcon, PauseFilledIcon, PlayFilledIcon, TvIcon } from "./icons";
import { ReactionIcon } from "./reaction-icon";
import { clock } from "@/lib/format";
import type { Duet, DuetKind } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Media engine: one <audio> and one <video> for the whole app, so a   */
/* Duet keeps playing across chats, with the screen locked, etc.       */
/* ------------------------------------------------------------------ */

let audioEl: HTMLAudioElement | null = null;
let videoEl: HTMLVideoElement | null = null;
let videoHost: HTMLDivElement | null = null;

const getAudio = () => {
  if (!audioEl) {
    audioEl = new Audio();
    audioEl.preload = "auto";
  }
  return audioEl;
};

/** The video lives in a hidden holder until the Duet page shows it (moving it doesn't stop it). */
export const getVideo = () => {
  if (!videoEl) {
    videoEl = document.createElement("video");
    videoEl.preload = "auto";
    videoEl.playsInline = true;
    videoEl.setAttribute("webkit-playsinline", "");
    videoEl.className = "h-full w-full bg-black object-contain";
    videoHost = document.createElement("div");
    videoHost.setAttribute("aria-hidden", "true");
    videoHost.style.cssText = "position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:0;pointer-events:none;overflow:hidden;";
    videoHost.appendChild(videoEl);
    document.body.appendChild(videoHost);
  }
  return videoEl;
};

/** YouTube's player, driven through the same calls as a media element. */
const ytEl = () => getYt() as unknown as HTMLMediaElement;
const mediaFor = (kind: DuetKind | undefined): HTMLMediaElement =>
  kind === "video" || kind === "movie" ? getVideo() : kind === "youtube" ? ytEl() : getAudio();
/** A pasted direct-media link stores its URL as the fileId (vs an uploaded-file id). */
const isExternalUrl = (fileId: string) => /^https?:\/\//i.test(fileId);
/** Has a Duet song/video loaded (not nothing, not the unlock blip of silence). */
const isFile = (el: HTMLMediaElement) =>
  el.src.includes("/api/files/") || el.src.includes("/api/movies/stream/") || el.src.startsWith("yt:") || isExternalUrl(el.src);
const isYt = (el: HTMLMediaElement) => el.src.startsWith("yt:") || "nudge" in el;
const srcFor = (d: Duet) =>
  d.kind === "youtube"
    ? `yt:${d.fileId}`
    : d.kind === "movie"
      ? `/api/movies/stream/${d.fileId}`
      : isExternalUrl(d.fileId) // a pasted direct-media link: stream it straight from the URL
        ? d.fileId
        : `/api/files/${d.fileId}`;
/** Every element the engine may have loaded, created or not. */
const allLoaded = () => [audioEl, videoEl, ...(ytCreated ? [ytEl()] : [])].filter(Boolean) as HTMLMediaElement[];
let ytCreated = false;

/** 0.1s of silence, played inside a tap so the phone lets us start the real song later. */
let silentUrl: string | null = null;
function silence() {
  if (silentUrl) return silentUrl;
  const n = 800;
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + n, true);
  str(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  str(36, "data");
  v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  silentUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  return silentUrl;
}

/** Where in the song everyone should be right now, by the server clock. */
function expectedPosition(d: Duet, now: number, len?: number) {
  const pos = d.playing ? d.position + Math.max(0, now - d.updatedAt) / 1000 : d.position;
  const max = d.duration || len;
  return max ? Math.min(pos, max) : pos;
}

/** Only real media elements can play 3% faster/slower (YouTube can't). */
const canNudge = (a: HTMLMediaElement) => (a as unknown as { nudge?: boolean }).nudge !== false;

/** Native fullscreen (iOS shows its own player there; its buttons should act for both). */
const inFullscreen = (el: HTMLMediaElement) =>
  !!document.fullscreenElement || !!(el as HTMLVideoElement & { webkitDisplayingFullscreen?: boolean }).webkitDisplayingFullscreen;

/* Sync tuning. Small drift is fixed by playing 3% faster/slower (inaudible);
   only a big gap jumps, and after any jump we let playback settle first. */
const NUDGE_START = 0.25; // s off before nudging
const NUDGE_STOP = 0.06; // s off to stop nudging
const JUMP = 1.5; // s off before jumping
const JUMP_YT = 0.8; // YouTube can't nudge its speed, so it corrects smaller gaps by jumping
const SETTLE_MS = 3500; // quiet time after a jump / stall
const MAX_JUMPS = 3; // jumps per 30s before we stop jumping and just catch up gently

/** Is `t` already downloaded? Jumping there is instant; anywhere else has to load first. */
const isBuffered = (a: HTMLMediaElement, t: number) => {
  if (!a.buffered) return false;
  for (let i = 0; i < a.buffered.length; i++) if (t >= a.buffered.start(i) && t <= a.buffered.end(i) - 0.5) return true;
  return false;
};

type DuetControls = {
  /** Call first thing in a tap, before any upload or request. */
  unlock: () => void;
  join: (conversationId: string) => void;
  leave: () => void;
  toggle: (conversationId: string) => void;
  seek: (conversationId: string, seconds: number) => void;
};

const DuetContext = createContext<DuetControls | null>(null);

/** Duet actions, plus which chat I'm listening to and whether the phone paused me. */
export function useDuet() {
  const ctx = useContext(DuetContext);
  if (!ctx) throw new Error("useDuet must be used inside DuetProvider");
  const { joined, needsTap } = useDuetPlayer(useShallow((s) => ({ joined: s.joined, needsTap: s.needsTap })));
  return { ...ctx, joined, needsTap };
}

/** Playback position: only components showing a clock subscribe to it (it ticks every second). */
export const useDuetClock = () => useDuetPlayer(useShallow((s) => ({ time: s.time, duration: s.duration })));

const setJoined = (joined: string | null) => useDuetPlayer.setState({ joined });
const setTime = (time: number) => useDuetPlayer.setState({ time });
const setDuration = (duration: number) => useDuetPlayer.setState({ duration });
const setNeedsTap = (needsTap: boolean) => useDuetPlayer.setState({ needsTap });

export function DuetProvider({ children }: { children: React.ReactNode }) {
  const { me, duets, duetAction, serverNow, conversations } = useChat();
  const joined = useDuetPlayer((s) => s.joined);

  const duet = joined ? duets[joined] : undefined;
  const duetRef = useRef(duet);
  const joinedRef = useRef(joined);
  const meRef = useRef(me.id);
  useEffect(() => {
    duetRef.current = duet;
    joinedRef.current = joined;
    meRef.current = me.id;
  }, [duet, joined, me.id]);

  const loadedFile = useRef<string | null>(null);
  const lastTransport = useRef("");
  /** Pauses/seeks we make ourselves, so their events aren't mistaken for the user or the phone. */
  const selfPausing = useRef(false);
  const selfSeeking = useRef(false);
  const settleUntil = useRef(0);
  /** How long a jump takes to start playing again on this connection (s); we aim that far ahead. */
  const seekLead = useRef(1.5);
  const jumpedAt = useRef(0);
  const jumps = useRef<number[]>([]);
  const reported = useRef("");
  /** When the current element last started playing (0 = not playing). */
  const playingSince = useRef(0);
  const nudging = useRef(false);
  const unlocked = useRef(new Set<HTMLMediaElement>());

  const active = () => mediaFor(duetRef.current?.kind);

  const send = useCallback(
    (action: "play" | "pause" | "seek", position: number) => {
      const c = joinedRef.current;
      if (c) duetAction(c, { action, position }).catch(() => {});
    },
    [duetAction],
  );

  /**
   * Jump to `to`. With `chase` (catching up with a playing Duet), aim ahead by the time the
   * jump will take to load, or we'd arrive late and jump again, forever, on a slow connection.
   */
  const jump = (a: HTMLMediaElement, to: number, chase = false) => {
    if (chase && !isBuffered(a, to)) {
      to += seekLead.current;
      jumpedAt.current = Date.now();
    } else jumpedAt.current = 0;
    jumps.current = [...jumps.current.filter((t) => Date.now() - t < 30_000), Date.now()];
    selfSeeking.current = true;
    a.currentTime = to;
    a.playbackRate = 1;
    nudging.current = false;
    settleUntil.current = Date.now() + SETTLE_MS;
  };

  const unlock = useCallback(() => {
    // Each element needs its own tap on iPhone: play a blip of silence on both.
    for (const a of [getAudio(), getVideo()] as HTMLMediaElement[]) {
      if (unlocked.current.has(a) || (a.src && !a.paused)) continue;
      a.src = silence();
      if (a === mediaFor(duetRef.current?.kind)) loadedFile.current = null;
      const silent = a.src;
      a.play()
        .then(() => {
          unlocked.current.add(a);
          // Only stop the silence; the real song may already have taken over.
          if (a.src === silent) {
            selfPausing.current = true;
            a.pause();
          }
        })
        .catch(() => {});
    }
  }, []);

  /** Load the song if needed and line it up with everyone else. */
  const sync = useCallback(
    (d: Duet, fromTap = false) => {
      // Embeds (foreign iframes) have no media element to drive — DuetScreen mounts
      // the iframe. Just silence anything still playing and follow the server clock.
      if (d.kind === "embed") {
        for (const other of allLoaded()) {
          if (!other.paused) {
            selfPausing.current = true;
            other.pause();
          }
        }
        setYtVisible(false);
        loadedFile.current = d.fileId;
        useDuetPlayer.setState({ error: null });
        if (fromTap) setNeedsTap(false);
        return;
      }
      if (d.kind === "youtube") ytCreated = true;
      const a = mediaFor(d.kind);
      // Switching between a song, a video and YouTube: silence the others.
      for (const other of allLoaded()) {
        if (other === a || !isFile(other)) continue;
        if (!other.paused) {
          selfPausing.current = true;
          other.pause();
        }
        other.removeAttribute("src");
        other.load();
      }
      setYtVisible(d.kind === "youtube");
      if (loadedFile.current !== d.fileId || !isFile(a)) {
        a.src = srcFor(d);
        useDuetPlayer.setState({ error: null });
        loadedFile.current = d.fileId;
        lastTransport.current = "";
        settleUntil.current = Date.now() + SETTLE_MS;
      }
      // Only re-line-up when play/pause/seek/song actually changed; listener
      // heartbeats and queue edits must never move the playhead.
      const transport = `${d.fileId}|${d.playing}|${d.position}|${d.updatedAt}`;
      const changed = transport !== lastTransport.current;
      lastTransport.current = transport;
      if (changed || fromTap) {
        const lineUp = () => {
          const cur = duetRef.current ?? d;
          if (cur.fileId !== loadedFile.current) return;
          const target = expectedPosition(cur, serverNow(), a.duration);
          // My own action: I'm already there; only fix a real gap.
          const tolerance = cur.by === meRef.current && !fromTap ? 1 : 0.35;
          if (Math.abs(a.currentTime - target) > tolerance) jump(a, target, cur.playing);
        };
        if (a.readyState >= 1) lineUp();
        else a.addEventListener("loadedmetadata", lineUp, { once: true });
      }
      if (d.playing) {
        if (a.paused) {
          a.play()
            .then(() => setNeedsTap(false))
            .catch(() => setNeedsTap(true));
        }
      } else if (!a.paused) {
        selfPausing.current = true;
        a.pause();
      }
      if (fromTap) setNeedsTap(false);
    },
    [serverNow],
  );

  const join = useCallback(
    (conversationId: string) => {
      const d = duets[conversationId];
      setJoined(conversationId);
      joinedRef.current = conversationId;
      if (d) {
        duetRef.current = d;
        sync(d, true);
      }
    },
    [duets, sync],
  );

  const leave = useCallback(() => {
    const c = joinedRef.current;
    selfPausing.current = true;
    active().pause();
    setYtVisible(false);
    setJoined(null);
    setNeedsTap(false);
    if (c) duetAction(c, { action: "listen", here: false }).catch(() => {});
  }, [duetAction]);

  const toggle = useCallback(
    (conversationId: string) => {
      const d = duets[conversationId];
      if (!d) return;
      if (joinedRef.current !== conversationId) return join(conversationId);
      // Embed: can't drive a foreign iframe — just flip the shared play state for both.
      if (d.kind === "embed") {
        if (d.playing) send("pause", 0);
        else send("play", 0);
        return;
      }
      const a = mediaFor(d.kind);
      if (useDuetPlayer.getState().needsTap && d.playing) return sync(d, true); // just me catching up
      if (d.playing) {
        selfPausing.current = true;
        a.pause();
        send("pause", a.currentTime);
      } else {
        a.play().catch(() => {});
        send("play", a.currentTime);
      }
    },
    [duets, join, sync, send],
  );

  const seek = useCallback(
    (conversationId: string, seconds: number) => {
      if (joinedRef.current !== conversationId) return;
      if (duetRef.current?.kind === "embed") return; // foreign iframe — can't seek it
      jump(active(), seconds);
      setTime(seconds);
      send("seek", seconds);
    },
    [send],
  );

  // Follow every shared change (play, pause, seek, new song); leave when the Duet ends.
  useEffect(() => {
    if (!joined) return;
    if (duet === null) {
      for (const a of allLoaded()) {
        if (!a.paused) {
          selfPausing.current = true;
          a.pause();
        }
        if (isYt(a)) a.removeAttribute("src");
      }
      setYtVisible(false);
      setJoined(null);
      return;
    }
    if (duet) sync(duet);
  }, [joined, duet, sync]);

  // Media events on both elements: the phone pausing us, stalls, the song ending,
  // and (in native fullscreen) the user's own taps on the system player.
  useEffect(() => {
    const els = [getAudio(), getVideo(), ytEl()] as HTMLMediaElement[];
    const isActive = (a: HTMLMediaElement) => a === active() && isFile(a) && !!joinedRef.current;
    const handlers = els.map((a) => {
      const onPause = () => {
        if (selfPausing.current) {
          selfPausing.current = false;
          return;
        }
        const wasPlaying = playingSince.current && Date.now() - playingSince.current > 800;
        playingSince.current = 0;
        if (!isActive(a) || !duetRef.current?.playing || a.ended) return;
        // A tap on the YouTube picture (page in view, after it really played) is the user
        // pausing: pause for both. A start the browser blocked only needs a tap here.
        if (inFullscreen(a) || (isYt(a) && wasPlaying && document.visibilityState === "visible")) send("pause", a.currentTime);
        else setNeedsTap(true);
      };
      const onPlay = () => {
        setNeedsTap(false);
        if (isActive(a) && (inFullscreen(a) || isYt(a)) && duetRef.current && !duetRef.current.playing) send("play", a.currentTime);
      };
      const onSeeked = () => {
        if (selfSeeking.current) {
          selfSeeking.current = false;
          return;
        }
        if (isActive(a) && inFullscreen(a)) {
          settleUntil.current = Date.now() + SETTLE_MS;
          send("seek", a.currentTime);
        }
      };
      // Buffering: stop nudging, and give it a moment once it plays again.
      const onWaiting = () => {
        a.playbackRate = 1;
        nudging.current = false;
      };
      const onPlaying = () => {
        if (isActive(a) && !playingSince.current) playingSince.current = Date.now();
        settleUntil.current = Math.max(settleUntil.current, Date.now() + 1500);
        // Learn how long jumps take to load here, for the next one.
        if (jumpedAt.current && Date.now() - jumpedAt.current < 20_000) {
          const took = (Date.now() - jumpedAt.current) / 1000 + 0.3;
          seekLead.current = Math.min(10, Math.max(0.5, seekLead.current * 0.4 + took * 0.6));
        }
        jumpedAt.current = 0;
      };
      // Song finished: the server moves on to Up next (or stops at the end).
      const onEnded = () => {
        const d = duetRef.current;
        const c = joinedRef.current;
        if (d && c && isActive(a)) duetAction(c, { action: "ended", fileId: d.fileId }).catch(() => {});
      };
      // YouTube refused the video (owner blocks embedding, removed…): say so on the Duet page.
      const onError = () => {
        if (isActive(a)) useDuetPlayer.setState({ error: (a as unknown as YtMedia).error ?? "This video can't play here" });
      };
      const map = { pause: onPause, play: onPlay, seeked: onSeeked, waiting: onWaiting, playing: onPlaying, ended: onEnded, error: onError };
      Object.entries(map).forEach(([k, fn]) => a.addEventListener(k, fn));
      return () => Object.entries(map).forEach(([k, fn]) => a.removeEventListener(k, fn));
    });
    return () => handlers.forEach((off) => off());
  }, [duetAction, send]);

  // Progress + gentle drift correction.
  useEffect(() => {
    if (!joined) return;
    const t = window.setInterval(() => {
      const d = duetRef.current;
      // Embeds: no media element to read or correct — just show the server clock.
      if (d?.kind === "embed") {
        setTime(expectedPosition(d, serverNow(), d.duration ?? undefined));
        setDuration(d.duration ?? 0);
        return;
      }
      const a = active();
      setTime(a.currentTime);
      const len = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : (d?.duration ?? 0);
      setDuration(len);
      // YouTube only tells the player how long a video is: share it so everyone's seek bar works.
      if (d && joinedRef.current && (d.kind === "youtube" || d.kind === "movie") && !d.duration && Number.isFinite(a.duration) && a.duration > 0 && reported.current !== d.fileId) {
        reported.current = d.fileId;
        duetAction(joinedRef.current, { action: "duration", fileId: d.fileId, seconds: a.duration }).catch(() => {});
      }
      if (!d || !d.playing || a.paused || a.seeking || a.readyState < 3 || !isFile(a)) {
        if (a.playbackRate !== 1) a.playbackRate = 1;
        nudging.current = false;
        return;
      }
      if (len) {
        try {
          navigator.mediaSession?.setPositionState?.({ duration: len, position: Math.min(a.currentTime, len), playbackRate: 1 });
        } catch {}
      }
      if (Date.now() < settleUntil.current) return;
      const target = expectedPosition(d, serverNow(), a.duration);
      const drift = a.currentTime - target;
      const off = Math.abs(drift);
      const recentJumps = jumps.current.filter((t) => Date.now() - t < 30_000).length;
      const limit = canNudge(a) ? JUMP : JUMP_YT;
      if (off > limit && recentJumps < MAX_JUMPS) {
        jump(a, target, drift < 0);
      } else if (off > limit && canNudge(a)) {
        // Jumping isn't settling it (slow connection): catch up by playing a bit faster instead.
        nudging.current = true;
        const rate = drift > 0 ? 0.92 : 1.08;
        if (a.playbackRate !== rate) a.playbackRate = rate;
      } else if (!canNudge(a)) {
        // YouTube can't change speed finely; small gaps are left alone.
      } else if (off > NUDGE_START || (nudging.current && off > NUDGE_STOP)) {
        nudging.current = true;
        const rate = drift > 0 ? 0.97 : 1.03;
        if (a.playbackRate !== rate) a.playbackRate = rate;
      } else if (nudging.current || a.playbackRate !== 1) {
        nudging.current = false;
        a.playbackRate = 1;
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [joined, serverNow, duetAction]);

  // Heartbeat so the other person sees I'm listening (also refines the clock).
  const fileId = duet?.fileId;
  useEffect(() => {
    if (!joined || !fileId) return;
    const ping = () => duetAction(joined, { action: "listen", here: true }).catch(() => {});
    ping();
    const t = window.setInterval(ping, 20_000);
    return () => window.clearInterval(t);
  }, [joined, fileId, duetAction]);

  // Tapping the floating YouTube window opens the Duet page.
  const router = useRouter();
  useEffect(() => {
    const open = () => joinedRef.current && router.push(`/c/${joinedRef.current}/duet`);
    window.addEventListener("dechat:open-duet", open);
    return () => window.removeEventListener("dechat:open-duet", open);
  }, [router]);

  // Lock screen / control centre / headphone buttons.
  const roomName = useChatStore((s) => s.rooms.find((r) => r.id === joined)?.name);
  const otherName = roomName ?? conversations.find((c) => c.id === joined)?.other.name;
  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms) return;
    if (!joined || !duet) {
      ms.metadata = null;
      return;
    }
    ms.metadata = new MediaMetadata({
      title: duet.title,
      artist: roomName ? `Duet · ${roomName}` : otherName ? `Duet with ${otherName}` : "Duet",
      album: "deChat",
      artwork: [{ src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }],
    });
    ms.playbackState = duet.playing ? "playing" : "paused";
  }, [joined, duet, otherName, roomName]);

  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms || !joined) return;
    const set = (action: MediaSessionAction, fn: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, fn);
      } catch {}
    };
    set("play", () => toggle(joined));
    set("pause", () => toggle(joined));
    set("seekto", (e) => e.seekTime != null && seek(joined, e.seekTime));
    set("seekbackward", () => seek(joined, Math.max(0, active().currentTime - 10)));
    set("seekforward", () => seek(joined, active().currentTime + 10));
    set("nexttrack", () => duetAction(joined, { action: "next" }).catch(() => {}));
    return () => {
      (["play", "pause", "seekto", "seekbackward", "seekforward", "nexttrack"] as MediaSessionAction[]).forEach((a) => set(a, null));
    };
  }, [joined, toggle, seek, duetAction]);

  const value = useMemo(() => ({ unlock, join, leave, toggle, seek }), [unlock, join, leave, toggle, seek]);
  return (
    <DuetContext.Provider value={value}>
      {children}
      <DuetMini />
      <DuetInviteBanner />
      <RaceInviteBanner />
    </DuetContext.Provider>
  );
}

/* ------------------------------------------------------------------ */
/* The video picture: borrows the shared <video> while mounted         */
/* ------------------------------------------------------------------ */

export function DuetScreen({
  className = "",
  youtube = false,
  embed = false,
  embedSrc,
}: {
  className?: string;
  youtube?: boolean;
  embed?: boolean;
  embedSrc?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || embed) return;
    // YouTube's player can't be moved (it would reload): it's laid over this box instead.
    if (youtube) {
      setYtScreen(el);
      return () => setYtScreen(null);
    }
    const v = getVideo();
    el.appendChild(v);
    return () => {
      if (videoHost && v.parentElement === el) videoHost.appendChild(v);
    };
  }, [youtube, embed]);
  // An embeddable link (Vimeo, SoundCloud, …): its own player in an iframe. We can't
  // drive its clock, so sync is best-effort — everyone just opens the same spot.
  if (embed) {
    return (
      <iframe
        src={embedSrc}
        title="Duet"
        className={`bg-black ${className}`}
        allow="autoplay; fullscreen; encrypted-media; picture-in-picture; clipboard-write"
        allowFullScreen
        referrerPolicy="no-referrer"
      />
    );
  }
  return <div ref={box} className={`overflow-hidden bg-black ${className}`} />;
}

/** Fullscreen / picture-in-picture for the Duet video, where the browser supports them. */
export function videoTools() {
  const v = getVideo() as HTMLVideoElement & {
    webkitEnterFullscreen?: () => void;
    webkitSetPresentationMode?: (m: string) => void;
  };
  return {
    /** The system player, with its own controls; play/pause/seek there act for both. */
    fullscreen: () => {
      v.controls = true;
      const done = () => {
        if (inFullscreen(v)) return;
        v.controls = false;
        document.removeEventListener("fullscreenchange", done);
        v.removeEventListener("webkitendfullscreen", done);
      };
      document.addEventListener("fullscreenchange", done);
      v.addEventListener("webkitendfullscreen", done);
      if (v.requestFullscreen) v.requestFullscreen().catch(() => (v.webkitEnterFullscreen ? v.webkitEnterFullscreen() : done()));
      else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
      else done();
    },
    pip: () => {
      if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
      else if (v.requestPictureInPicture) v.requestPictureInPicture().catch(() => {});
      else v.webkitSetPresentationMode?.("picture-in-picture");
    },
  };
}

/* ------------------------------------------------------------------ */
/* Reactions: emoji floating up over the player for both people        */
/* ------------------------------------------------------------------ */

type Floater = { id: string; emoji: string; left: number; sway: number; rise: number; mine: boolean };

export function DuetReactions({ conversationId, rise = -260 }: { conversationId: string; rise?: number }) {
  const me = useChatStore((s) => s.me.id);
  const [items, setItems] = useState<Floater[]>([]);
  useEffect(
    () =>
      onServerEvent((e) => {
        if (e.type !== "duetReaction" || e.conversationId !== conversationId) return;
        const mine = e.userId === me;
        const f: Floater = {
          id: e.id,
          emoji: e.emoji,
          // Mine drift up the right side, theirs the left.
          left: (mine ? 62 : 14) + Math.random() * 22,
          sway: Math.round((Math.random() - 0.5) * 60),
          rise: rise * (0.8 + Math.random() * 0.35),
          mine,
        };
        setItems((all) => [...all.slice(-24), f]);
        window.setTimeout(() => setItems((all) => all.filter((x) => x.id !== f.id)), 2600);
      }),
    [conversationId, me, rise],
  );
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      {items.map((f) => (
        <span
          key={f.id}
          className="absolute bottom-6 drop-shadow-[0_4px_10px_rgba(0,0,0,0.35)] animate-[float-up_2.5s_ease-out_forwards]"
          style={{ left: `${f.left}%`, ["--sway" as string]: `${f.sway}px`, ["--rise" as string]: `${f.rise}px` }}
        >
          <ReactionIcon emoji={f.emoji} className="h-9 w-9" />
        </span>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Status line under the name in the chat header: zero extra space     */
/* ------------------------------------------------------------------ */

export function DuetStatus({
  conversationId,
  otherName,
  onOpen,
}: {
  conversationId: string;
  otherName: string;
  onOpen: () => void;
}) {
  const { me, duets } = useChat();
  const { joined, needsTap, toggle, join, leave } = useDuet();
  const { time } = useDuetClock();
  const duet = duets[conversationId];
  if (!duet) return null;
  const mine = joined === conversationId;
  const playing = mine && duet.playing && !needsTap;
  const first = otherName.split(" ")[0];
  const Icon = duet.kind === "audio" ? HeadphonesIcon : TvIcon;
  return (
    <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11.5px]">
      {mine ? (
        <button
          onClick={() => toggle(conversationId)}
          aria-label={playing ? "Pause for both" : "Play for both"}
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white text-black transition active:scale-90"
        >
          {playing ? <PauseFilledIcon className="h-3 w-3" /> : <PlayFilledIcon className="ml-px h-3 w-3" />}
        </button>
      ) : duet.kind !== "audio" ? (
        <button
          onClick={onOpen}
          className="h-6 shrink-0 rounded-full bg-white px-2.5 text-[11px] font-semibold text-black transition active:scale-95"
        >
          Watch
        </button>
      ) : (
        <button
          onClick={() => join(conversationId)}
          className="h-6 shrink-0 rounded-full bg-white px-2.5 text-[11px] font-semibold text-black transition active:scale-95"
        >
          Listen
        </button>
      )}
      <button onClick={onOpen} className="min-w-0 truncate text-left tabular-nums text-white/85">
        <Icon className={`mr-1 inline h-3 w-3 -translate-y-px ${playing ? "animate-pulse" : ""}`} />
        {duet.title}
        <span className="text-white/55">
          {mine ? ` · ${clock(time)}` : ` · ${duet.startedBy === me.id ? "you" : first} picked`}
        </span>
      </button>
      {mine && (
        <button
          onClick={leave}
          aria-label="Stop playing on this device"
          title="Stop"
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/15 text-white ring-1 ring-white/20 transition hover:bg-white/25 active:scale-90"
        >
          <CloseIcon className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Floating pill while the song plays and you're somewhere else        */
/* ------------------------------------------------------------------ */

function DuetMini() {
  const { joined, needsTap, toggle, leave } = useDuet();
  const duet = useChatStore((s) => (joined ? s.duets[joined] : null));
  // Step aside while the + menu or a sheet is open, instead of floating on top of it.
  const covered = useHome((s) => s.actionsOpen || s.editingProfile);
  const path = usePathname();
  if (!joined || !duet || covered || path === `/c/${joined}` || path === `/c/${joined}/duet`) return null;
  const playing = duet.playing && !needsTap;
  const Icon = duet.kind === "audio" ? HeadphonesIcon : TvIcon;
  return (
    <div className="fixed bottom-[calc(max(env(safe-area-inset-bottom),14px)+84px)] right-3 z-40 flex shadow-lg shadow-black/40 max-w-[70vw] items-center gap-1 rounded-full bg-ui-field/90 py-1 pl-1 pr-3 ring-1 ring-white/15 backdrop-blur-md animate-[pop-in_200ms_ease-out]">
      <button
        onClick={() => toggle(joined)}
        aria-label={playing ? "Pause Duet" : "Play Duet"}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white text-black active:scale-95"
      >
        {playing ? <PauseFilledIcon className="h-3.5 w-3.5" /> : <PlayFilledIcon className="ml-0.5 h-3.5 w-3.5" />}
      </button>
      <Link href={duet.kind === "audio" ? `/c/${joined}` : `/c/${joined}/duet`} className="flex min-w-0 items-center gap-1.5 pl-1 text-[12px] font-medium">
        <Icon className={`h-3.5 w-3.5 shrink-0 ${playing ? "animate-pulse" : ""}`} />
        <span className="truncate">{duet.title}</span>
      </Link>
      <button
        onClick={leave}
        aria-label="Stop playing on this device"
        className="-mr-1.5 ml-1 grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/70 transition hover:bg-white/10 active:scale-90"
      >
        <CloseIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Chat list: who's listening/watching right now, with a Join button    */
/* ------------------------------------------------------------------ */

export function DuetChatLine({
  conversationId,
  other,
  group = false,
}: {
  conversationId: string;
  other: { id: string; name: string };
  group?: boolean;
}) {
  const duet = useChatStore((s) => s.duets[conversationId]);
  const meId = useChatStore((s) => s.me.id);
  const { joined, join } = useDuet();
  const router = useRouter();
  if (!duet) return null;
  const first = other.name.split(" ")[0];
  const mine = joined === conversationId;
  // A group: how many others are in. A chat: whether the other person is.
  const othersIn = duet.listeners.filter((id) => id !== meId).length;
  const theyreIn = group ? othersIn > 0 : duet.listeners.includes(other.id);
  const verb = duet.kind === "audio" ? "listening" : "watching";
  const Icon = duet.kind === "audio" ? HeadphonesIcon : TvIcon;
  const label = group
    ? theyreIn
      ? `${othersIn + (mine ? 1 : 0)} ${verb}`
      : mine
        ? "Waiting for others"
        : "Duet"
    : mine
      ? theyreIn
        ? `You're both ${verb}`
        : `Waiting for ${first}`
      : theyreIn
        ? `${first} is ${verb}`
        : "Duet";
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className={`flex min-w-0 flex-1 items-center gap-1 truncate text-[12.5px] ${theyreIn && !mine ? "font-medium text-[var(--accent-soft)]" : "text-white/60"}`}>
        <Icon className={`h-3.5 w-3.5 shrink-0 ${duet.playing ? "animate-pulse" : ""}`} />
        <span className="truncate">
          {label} · {duet.title}
        </span>
      </span>
      {!mine && (
        <button
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (duet.kind === "audio") join(conversationId);
            else router.push(`/c/${conversationId}/duet`);
          }}
          className="h-6 shrink-0 rounded-full bg-white px-2.5 text-[11px] font-semibold text-black transition active:scale-95"
        >
          Join
        </button>
      )}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Banner when someone starts a Duet with you or calls you in           */
/* ------------------------------------------------------------------ */

type Invite = { conversationId: string; from: string; title: string; kind: DuetKind; key: number };

function DuetInviteBanner() {
  const { joined, join } = useDuet();
  const conversations = useChatStore((s) => s.conversations);
  const rooms = useChatStore((s) => s.rooms);
  const router = useRouter();
  const path = usePathname();
  const [invite, setInvite] = useState<Invite | null>(null);

  useEffect(
    () =>
      onServerEvent((e) => {
        if (e.type !== "duetInvite") return;
        setInvite({ conversationId: e.conversationId, from: e.from, title: e.title, kind: e.kind, key: Date.now() });
      }),
    [],
  );

  useEffect(() => {
    if (!invite) return;
    const t = window.setTimeout(() => setInvite(null), 15_000);
    return () => window.clearTimeout(t);
  }, [invite]);

  if (!invite || joined === invite.conversationId || path === `/c/${invite.conversationId}/duet`) return null;
  const room = rooms.find((r) => r.id === invite.conversationId);
  const who = room ? room.members.find((u) => u.id === invite.from) : conversations.find((c) => c.id === invite.conversationId)?.other;
  if (!who) return null;
  const audio = invite.kind === "audio";
  const Icon = audio ? HeadphonesIcon : TvIcon;
  const accept = () => {
    setInvite(null);
    if (audio) join(invite.conversationId);
    // Rooms have no chat screen: go to the player.
    router.push(audio && !room ? `/c/${invite.conversationId}` : `/c/${invite.conversationId}/duet`);
  };
  return (
    <div
      key={invite.key}
      role="alert"
      className="fixed inset-x-3 top-[max(env(safe-area-inset-top),10px)] z-50 mx-auto flex max-w-md items-center gap-3 rounded-[22px] bg-ui-raised/95 p-2.5 pr-3 shadow-2xl shadow-black/50 ring-1 ring-white/15 backdrop-blur-md animate-[sheet-down_260ms_ease-out]"
    >
      <span className="relative shrink-0">
        <Avatar user={who} size={40} />
        <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-white text-black ring-2 ring-ui-raised">
          <Icon className="h-3 w-3" />
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold">
          {who.name.split(" ")[0]} wants to {audio ? "listen" : "watch"} {room ? `in ${room.name}` : "with you"}
        </span>
        <span className="block truncate text-[12px] text-white/60">{invite.title}</span>
      </span>
      <button
        onClick={accept}
        className="h-9 shrink-0 rounded-full bg-white px-4 text-[13px] font-semibold text-black transition active:scale-95"
      >
        Join
      </button>
      <button
        onClick={() => setInvite(null)}
        aria-label="Dismiss"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/55 transition hover:bg-white/10"
      >
        <CloseIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/**
 * Start a YouTube video inside the user's tap, before the server confirms it:
 * browsers only allow sound right after a tap, and the round trip would use it up.
 */
export function primeYoutube(videoId: string) {
  ytCreated = true;
  setYtVisible(true);
  const yt = ytEl();
  yt.src = `yt:${videoId}`;
  yt.play().catch(() => {});
}

/** Get YouTube's player ready with this video (off-screen), so the next tap can start it. */
export function warmYoutube(videoId: string) {
  getYt().warm(videoId);
}
