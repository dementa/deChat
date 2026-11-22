"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Avatar } from "./avatar";
import { useChat, useDuetPeople } from "./chat-store";
import { DuetReactions, DuetScreen, useDuet, useDuetClock } from "./duet";
import { Back10Icon, CloseIcon, PauseFilledIcon, PlayFilledIcon } from "./icons";
import { clock } from "@/lib/format";
import { DUET_REACTIONS } from "@/lib/types";

const HIDE_AFTER_MS = 3500;

type FsDoc = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };

/**
 * deChat's own full screen for Duet videos (YouTube and uploads). Unlike the phone's
 * player it keeps our layer on top: reactions float over the video, a reaction rail
 * sits at the side, and tapping shows the controls (they fade again on their own).
 *
 * Layers (all fixed): black backdrop (z 44) < YouTube's player box (z 45) < overlay (z 46).
 * The whole page goes full screen, so YouTube's box, which lives on <body>, stays visible.
 */
export function DuetTheater({ id, onClose }: { id: string; onClose: () => void }) {
  const { me, duets, duetAction } = useChat();
  const { joined, needsTap, toggle, seek } = useDuet();
  const { time, duration } = useDuetClock();
  const { label, people, room } = useDuetPeople(id);
  const duet = duets[id];
  const mine = joined === id;
  const playing = mine && !!duet?.playing && !needsTap;
  const len = (mine && duration) || duet?.duration || 0;
  const [shown, setShown] = useState(true);
  const [scrub, setScrub] = useState<number | null>(null);
  const at = mine ? (scrub ?? time) : 0;
  const timer = useRef<number | undefined>(undefined);

  /** Show the controls, then fade them after a few quiet seconds. */
  const poke = useCallback(() => {
    setShown(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShown(false), HIDE_AFTER_MS);
  }, []);

  // Go full screen (the whole page) and try landscape; leave when closed.
  useEffect(() => {
    const doc = document as FsDoc;
    const root = document.documentElement as FsEl;
    const enter = root.requestFullscreen?.bind(root) ?? (root.webkitRequestFullscreen ? async () => root.webkitRequestFullscreen!() : null);
    Promise.resolve(enter?.())
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.("landscape"))
      .catch(() => {});
    // Leaving full screen with the system gesture / Esc closes this view too.
    let wasFull = false;
    const onChange = () => {
      const full = !!(doc.fullscreenElement || doc.webkitFullscreenElement);
      if (wasFull && !full) onClose();
      wasFull = full;
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
      window.removeEventListener("keydown", esc);
      try {
        screen.orientation?.unlock?.();
      } catch {}
      if (doc.fullscreenElement) document.exitFullscreen().catch(() => {});
      else if (doc.webkitFullscreenElement) doc.webkitExitFullscreen?.();
    };
  }, [onClose]);

  // Controls start visible; fade them after a few seconds.
  useEffect(() => {
    timer.current = window.setTimeout(() => setShown(false), HIDE_AFTER_MS);
    return () => window.clearTimeout(timer.current);
  }, []);

  // The Duet ended: nothing to show.
  useEffect(() => {
    if (duet === null) onClose();
  }, [duet, onClose]);

  /** Seek once, when the finger lets go of the timeline. */
  const commit = () => {
    if (scrub == null) return;
    seek(id, scrub);
    setScrub(null);
  };

  if (!duet) return null;
  const here = people.filter((p) => duet.listeners.includes(p.id));
  const react = (emoji: string) => {
    poke();
    duetAction(id, { action: "react", emoji }).catch(() => {});
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-[44] flex items-center justify-center bg-black">
        <DuetScreen youtube={duet.kind === "youtube"} className="h-full w-full" />
      </div>

      <div className="fixed inset-0 z-[46] select-none text-white">
        {/* Taps anywhere on the picture bring the controls back (or hide them). */}
        <button
          aria-label={shown ? "Hide controls" : "Show controls"}
          onClick={() => (shown ? setShown(false) : poke())}
          className="absolute inset-0 h-full w-full cursor-default"
        />

        <DuetReactions conversationId={id} rise={-360} />

        {/* Side rail: who's here and reactions; always within reach. */}
        <aside className="absolute right-[max(env(safe-area-inset-right),10px)] top-1/2 flex -translate-y-1/2 flex-col items-center gap-1.5 rounded-full bg-black/35 px-1.5 py-2.5 ring-1 ring-white/10 backdrop-blur-md">
          <div className="mb-1 flex flex-col items-center -space-y-2" title={`${here.length + (mine ? 1 : 0)} watching`}>
            <Avatar user={me} size={26} className="rounded-full ring-2 ring-black/50" />
            {here.slice(0, 3).map((p) => (
              <Avatar key={p.id} user={p} size={26} className="rounded-full ring-2 ring-black/50" />
            ))}
            {here.length > 3 && (
              <span className="grid h-[26px] w-[26px] place-items-center rounded-full bg-white/25 text-[10px] font-semibold ring-2 ring-black/50">
                +{here.length - 3}
              </span>
            )}
          </div>
          {DUET_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              onClick={() => react(emoji)}
              aria-label={`React ${emoji}`}
              className="grid h-9 w-9 place-items-center rounded-full text-[21px] transition hover:bg-white/15 active:scale-125"
            >
              {emoji}
            </button>
          ))}
        </aside>

        {/* Top: close and what's playing. */}
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/75 to-transparent px-[max(env(safe-area-inset-left),16px)] pb-10 pt-[max(env(safe-area-inset-top),14px)] transition-opacity duration-300 ${
            shown ? "opacity-100" : "opacity-0"
          }`}
        >
          <div className="flex items-center gap-3 pr-14">
            <button
              onClick={onClose}
              aria-label="Exit full screen"
              tabIndex={shown ? 0 : -1}
              className="pointer-events-auto grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/15 ring-1 ring-white/20 backdrop-blur-md"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-semibold">{duet.title}</p>
              <p className="truncate text-[12px] text-white/65">{room ? room.name : label ? `with ${label}` : ""}</p>
            </div>
          </div>
        </div>

        {/* Bottom: play/pause for everyone, and the timeline. */}
        <div
          className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-[max(env(safe-area-inset-left),16px)] pb-[max(env(safe-area-inset-bottom),14px)] pt-12 transition-opacity duration-300 ${
            shown ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <div className="flex items-center gap-3 pr-14">
            <button
              onClick={() => {
                poke();
                seek(id, Math.max(0, time - 10));
              }}
              disabled={!mine}
              aria-label="Back 10 seconds"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/85 disabled:opacity-30"
            >
              <Back10Icon className="h-6 w-6" />
            </button>
            <button
              onClick={() => {
                poke();
                toggle(id);
              }}
              aria-label={playing ? "Pause for everyone" : "Play for everyone"}
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white text-black active:scale-95"
            >
              {playing ? <PauseFilledIcon className="h-6 w-6" /> : <PlayFilledIcon className="ml-0.5 h-6 w-6" />}
            </button>
            <span className="w-11 text-right text-[11px] tabular-nums text-white/70">{clock(at)}</span>
            <input
              type="range"
              min={0}
              max={len || 1}
              step={1}
              value={Math.min(at, len || 1)}
              disabled={!mine || !len}
              onChange={(e) => {
                poke();
                setScrub(Number(e.target.value));
              }}
              onPointerUp={commit}
              onTouchEnd={commit}
              onKeyUp={commit}
              onBlur={commit}
              aria-label="Seek for everyone"
              className="h-5 min-w-0 flex-1 cursor-pointer accent-white disabled:opacity-40"
            />
            <span className="w-11 text-[11px] tabular-nums text-white/70">{len ? clock(len) : "–:––"}</span>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
