"use client";

import { ChevronLeft, FastForward, Loader2, Maximize, Minimize, Pause, PictureInPicture2, Play, Rewind, RotateCcw, RotateCw, SkipForward, Volume2, VolumeX } from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { VideoBar } from "./video-bar";

/**
 * deChat's video player (chat videos, Movies): the picture fills the screen and the controls
 * float over it — title bar on top; play, time, a smooth timeline, next, sound, picture-in-picture
 * and full screen at the bottom. They fade while playing; tap to bring them back. Double-tap the
 * left or right side to skip 10 s. Keys: space, ←/→, M, F.
 */

type Props = {
  src: string;
  title: string;
  sub?: string;
  onClose: () => void;
  /** Extra buttons for the top-right (download, …). */
  right?: React.ReactNode;
  /** Next episode/video. */
  next?: { label: string; onNext: () => void };
  /** Anything else for the <video> (events for saving progress, retries, …). */
  videoProps?: React.VideoHTMLAttributes<HTMLVideoElement>;
  videoKey?: string;
  /** Shown instead of the video (e.g. "can't play this format"). */
  error?: React.ReactNode;
};

type FsDoc = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
type WkVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void; webkitSetPresentationMode?: (m: string) => void };

export const VideoPlayer = forwardRef<HTMLVideoElement | null, Props>(function VideoPlayer(
  { src, title, sub, onClose, right, next, videoProps, videoKey, error },
  forwarded,
) {
  const box = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLVideoElement>(null);
  useImperativeHandle(forwarded, () => el.current as HTMLVideoElement, []);
  const timeLabel = useRef<HTMLSpanElement>(null);
  const [s, setS] = useState({ playing: false, waiting: true, t: 0, d: 0, buffered: 0 });
  const [shown, setShown] = useState(true);
  const [muted, setMuted] = useState(false);
  const [full, setFull] = useState(false);
  const [skip, setSkip] = useState<{ side: "l" | "r"; n: number } | null>(null);
  const hide = useRef<number | undefined>(undefined);
  const tapTimer = useRef<number | undefined>(undefined);
  const skipTimer = useRef<number | undefined>(undefined);
  const lastTap = useRef<{ at: number; side: "l" | "r" } | null>(null);
  const canPip = typeof document !== "undefined" && ("pictureInPictureEnabled" in document || "webkitSupportsPresentationMode" in HTMLVideoElement.prototype);

  const poke = useCallback(() => {
    setShown(true);
    window.clearTimeout(hide.current);
    hide.current = window.setTimeout(() => setShown(false), 3000);
  }, []);
  useEffect(
    () => () => {
      window.clearTimeout(hide.current);
      window.clearTimeout(tapTimer.current);
      window.clearTimeout(skipTimer.current);
    },
    [],
  );
  useEffect(() => {
    const onFs = () => setFull(!!((document as FsDoc).fullscreenElement || (document as FsDoc).webkitFullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    document.addEventListener("webkitfullscreenchange", onFs);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      document.removeEventListener("webkitfullscreenchange", onFs);
    };
  }, []);

  const sync = (v: HTMLVideoElement) =>
    setS((x) => ({
      ...x,
      t: v.currentTime,
      d: Number.isFinite(v.duration) ? v.duration : x.d,
      buffered: v.buffered.length ? v.buffered.end(v.buffered.length - 1) : 0,
    }));
  const toggle = () => {
    const v = el.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    poke();
  };
  const jump = (by: number) => {
    const v = el.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min((v.duration || Infinity) - 0.5, v.currentTime + by));
    sync(v);
  };
  const toggleFull = () => {
    const doc = document as FsDoc;
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      if (doc.exitFullscreen) doc.exitFullscreen().catch(() => {});
      else doc.webkitExitFullscreen?.();
      return;
    }
    const host = box.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null;
    if (host?.requestFullscreen)
      host
        .requestFullscreen()
        .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.("landscape"))
        .catch(() => {});
    else if (host?.webkitRequestFullscreen) host.webkitRequestFullscreen();
    // iPhone: only the video itself can go full screen (with the system's controls).
    else (el.current as WkVideo | null)?.webkitEnterFullscreen?.();
  };
  /** Floating window: keeps playing in a small window while you use the app or other apps. */
  const pip = () => {
    const v = el.current as WkVideo | null;
    if (!v) return;
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    else if (v.requestPictureInPicture) v.requestPictureInPicture().catch(() => {});
    else v.webkitSetPresentationMode?.("picture-in-picture");
  };
  const tap = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const side = x < 0.4 ? "l" : x > 0.6 ? "r" : null;
    const now = Date.now();
    const prev = lastTap.current;
    if (side && prev && prev.side === side && now - prev.at < 300) {
      window.clearTimeout(tapTimer.current);
      lastTap.current = { at: now, side };
      jump(side === "l" ? -10 : 10);
      setSkip((k) => ({ side, n: k?.side === side ? k.n + 1 : 1 }));
      window.clearTimeout(skipTimer.current);
      skipTimer.current = window.setTimeout(() => setSkip(null), 700);
      return;
    }
    lastTap.current = side ? { at: now, side } : null;
    window.clearTimeout(tapTimer.current);
    tapTimer.current = window.setTimeout(() => (shown && s.playing ? setShown(false) : poke()), side ? 300 : 0);
  };

  // Keyboard.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input,textarea")) return;
      if (e.key === "Escape" && !document.fullscreenElement) onClose();
      else if (e.key === " " || e.key === "k") {
        e.preventDefault();
        toggle();
      } else if (e.key === "ArrowRight") {
        jump(5);
        poke();
      } else if (e.key === "ArrowLeft") {
        jump(-5);
        poke();
      }
      else if (e.key === "m") setMuted((m) => !m);
      else if (e.key === "f") toggleFull();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const controls = shown || !s.playing;
  const btn = "grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/90 transition hover:bg-white/10 active:scale-90";
  const vp = videoProps ?? {};

  return (
    <div ref={box} className="keep-dark fixed inset-0 z-50 select-none overflow-hidden bg-black text-white animate-[fade-in_150ms_ease-out]">
      {error ? (
        <div className="flex h-full flex-col">
          <div className="flex items-center gap-2 px-3 pt-[max(env(safe-area-inset-top),10px)]">
            <button onClick={onClose} aria-label="Back" className={btn}>
              <ChevronLeft className="h-6 w-6" />
            </button>
            <p className="truncate text-[15px] font-semibold">{title}</p>
          </div>
          <div className="m-auto max-w-sm px-6 text-center text-[14px] text-white/70">{error}</div>
        </div>
      ) : (
        <>
          <video
            ref={el}
            key={videoKey}
            src={src}
            autoPlay
            playsInline
            preload="auto"
            muted={muted}
            {...vp}
            className="absolute inset-0 h-full w-full bg-black object-contain"
            onLoadedMetadata={(e) => (sync(e.currentTarget), vp.onLoadedMetadata?.(e))}
            onTimeUpdate={(e) => (sync(e.currentTarget), vp.onTimeUpdate?.(e))}
            onProgress={(e) => (sync(e.currentTarget), vp.onProgress?.(e))}
            onSeeked={(e) => (sync(e.currentTarget), vp.onSeeked?.(e))}
            onPlay={(e) => (setS((x) => ({ ...x, playing: true })), poke(), vp.onPlay?.(e))}
            onPlaying={(e) => (setS((x) => ({ ...x, playing: true, waiting: false })), vp.onPlaying?.(e))}
            onWaiting={(e) => (setS((x) => ({ ...x, waiting: true })), vp.onWaiting?.(e))}
            // Ready (even if the browser blocked autoplay): drop the spinner so ▶ shows.
            onCanPlay={(e) => (setS((x) => ({ ...x, waiting: false })), vp.onCanPlay?.(e))}
            onPause={(e) => (setS((x) => ({ ...x, playing: false })), setShown(true), vp.onPause?.(e))}
          />

          <button aria-label={controls ? "Hide controls" : "Show controls"} onClick={tap} className="absolute inset-0 h-full w-full cursor-default" />

          {skip && (
            <div
              key={`${skip.side}${skip.n}`}
              className={`pointer-events-none absolute top-1/2 flex -translate-y-1/2 items-center gap-1.5 rounded-full bg-black/45 px-4 py-2 text-[13px] font-semibold backdrop-blur-md animate-[pop-in_150ms_ease-out] ${skip.side === "l" ? "left-[12%]" : "right-[12%]"}`}
            >
              {skip.side === "l" ? <Rewind className="h-4 w-4" fill="currentColor" /> : null}
              {skip.n * 10}s
              {skip.side === "r" ? <FastForward className="h-4 w-4" fill="currentColor" /> : null}
            </div>
          )}

          {s.waiting && <Loader2 className="pointer-events-none absolute left-1/2 top-1/2 h-11 w-11 -translate-x-1/2 -translate-y-1/2 animate-spin text-white/90" />}

          {/* Centre: back 10, play/pause, forward 10 */}
          <div className={`pointer-events-none absolute inset-0 flex items-center justify-center gap-10 transition-opacity duration-300 ${controls && !s.waiting ? "opacity-100" : "opacity-0"}`}>
            <button onClick={() => (jump(-10), poke())} aria-label="Back 10 seconds" className={`grid h-12 w-12 place-items-center rounded-full bg-black/35 backdrop-blur-md active:scale-90 ${controls ? "pointer-events-auto" : ""}`}>
              <RotateCcw className="h-5 w-5" />
            </button>
            <button onClick={toggle} aria-label={s.playing ? "Pause" : "Play"} className={`grid h-[68px] w-[68px] place-items-center rounded-full bg-black/40 ring-1 ring-white/15 backdrop-blur-md active:scale-95 ${controls ? "pointer-events-auto" : ""}`}>
              {s.playing ? <Pause className="h-7 w-7" fill="currentColor" /> : <Play className="ml-1 h-7 w-7" fill="currentColor" />}
            </button>
            <button onClick={() => (jump(10), poke())} aria-label="Forward 10 seconds" className={`grid h-12 w-12 place-items-center rounded-full bg-black/35 backdrop-blur-md active:scale-90 ${controls ? "pointer-events-auto" : ""}`}>
              <RotateCw className="h-5 w-5" />
            </button>
          </div>

          {/* Top: back and title; extras on the right */}
          <div
            className={`absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/75 to-transparent px-[max(env(safe-area-inset-left),10px)] pb-10 pt-[max(env(safe-area-inset-top),10px)] transition-opacity duration-300 ${controls ? "opacity-100" : "pointer-events-none opacity-0"}`}
            onPointerDown={poke}
          >
            <button onClick={onClose} aria-label="Back" className={btn}>
              <ChevronLeft className="h-6 w-6" />
            </button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold">{title}</p>
              {sub && <p className="truncate text-[12px] text-white/60">{sub}</p>}
            </div>
            {right}
          </div>

          {/* Bottom: play, time, timeline, next, sound, floating window, full screen */}
          <div
            className={`absolute inset-x-0 bottom-0 flex items-center gap-0.5 bg-gradient-to-t from-black/80 to-transparent px-[max(env(safe-area-inset-left),6px)] pb-[max(env(safe-area-inset-bottom),8px)] pt-12 transition-opacity duration-300 sm:gap-1.5 sm:px-5 ${controls ? "opacity-100" : "pointer-events-none opacity-0"}`}
            onPointerDown={poke}
          >
            <button onClick={toggle} aria-label={s.playing ? "Pause" : "Play"} className={btn}>
              {s.playing ? <Pause className="h-5 w-5" fill="currentColor" /> : <Play className="ml-0.5 h-5 w-5" fill="currentColor" />}
            </button>
            <span ref={timeLabel} className="shrink-0 px-1 text-[11.5px] tabular-nums text-white/85" />
            <VideoBar
              time={s.t}
              length={s.d}
              playing={s.playing && !s.waiting}
              buffered={s.buffered}
              label={timeLabel}
              onCommit={(to) => {
                if (el.current) el.current.currentTime = to;
              }}
            />
            {next && (
              <button onClick={next.onNext} aria-label={`Next: ${next.label}`} title={`Next: ${next.label}`} className={btn}>
                <SkipForward className="h-5 w-5" fill="currentColor" />
              </button>
            )}
            <button onClick={() => setMuted((m) => !m)} aria-label={muted ? "Sound on" : "Mute"} className={btn}>
              {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
            </button>
            {canPip && (
              <button onClick={pip} aria-label="Floating window" title="Floating window" className={btn}>
                <PictureInPicture2 className="h-5 w-5" />
              </button>
            )}
            <button onClick={toggleFull} aria-label={full ? "Exit full screen" : "Full screen"} className={btn}>
              {full ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
            </button>
          </div>
        </>
      )}
    </div>
  );
});
