"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Avatar } from "./avatar";
import { useChat } from "./chat-store";
import { DuetReactions, useDuet, useDuetClock } from "./duet";
import { useSongMeta, type SongMeta } from "./song-meta";
import Link from "next/link";
import { ArrowLeft, BellRing, ChevronDown, Clock3, Heart, ListMusic, Music, Pause, Play, Plus, Repeat, Repeat1, Search, Share2, Shuffle, SkipBack, SkipForward, X } from "lucide-react";
import { ReactionIcon, reactionLabel } from "./reaction-icon";
import { clock } from "@/lib/format";
import { DUET_REACTIONS, type Duet, type DuetMedia, type QueuedSong, type User } from "@/lib/types";

/**
 * deChat Music — the Duet player for songs, in three screens:
 *   1. Library: song cards, Recent / Up next / Liked tabs, the track list and a mini player.
 *   2. Now playing: the record spinning under the song's colour card, a curved seek bar,
 *      shuffle · previous · play · next · repeat, and a Lyrics tab to pull up.
 *   3. Lyrics: the record at the edge of the screen, the words in time with the song.
 * Everything acts for everyone in the Duet (it's the same shared player as before).
 */

/* ------------------------------------------------------------------ */
/* Look                                                                */
/* ------------------------------------------------------------------ */

/** A stable colour per song (when there's no cover to take it from). */
export function songHue(title: string) {
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hues = [8, 18, 28, 340, 320, 285, 260, 200, 175];
  return hues[h % hues.length];
}


function Cover({ meta, hue, className = "", label = false }: { meta: SongMeta; hue: number; className?: string; label?: boolean }) {
  return (
    <div className={`relative overflow-hidden ${className}`} style={{ background: `linear-gradient(160deg, hsl(${hue} 70% 52%), hsl(${hue} 75% 28%))` }}>
      {meta.cover ? (
        // eslint-disable-next-line @next/next/no-img-element -- album art from the song file
        <img src={meta.cover} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        // No cover anywhere: deChat's default — the song's colour, a record groove and a note.
        <span className="absolute inset-0 grid place-items-center" style={{ background: `radial-gradient(circle at 30% 25%, hsl(${hue} 80% 62% / 0.55), transparent 55%), repeating-radial-gradient(circle at 50% 50%, rgba(255,255,255,0.05) 0 1px, transparent 1px 6px)` }}>
          <Music className="h-[34%] w-[34%] text-white/75" strokeWidth={1.6} />
        </span>
      )}
      {label && (
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/45 to-transparent px-3 pb-2.5 pt-8 text-center text-[12.5px] font-medium text-white">
          {meta.album || meta.title}
        </span>
      )}
    </div>
  );
}

/* Icons: Lucide */
const RepeatIcon = ({ mode, className }: { mode: "off" | "all" | "one"; className?: string }) =>
  mode === "one" ? <Repeat1 className={className} /> : <Repeat className={className} />;

/* ------------------------------------------------------------------ */
/* Spinning record + curved seek bar (drawn every frame, no re-render) */
/* ------------------------------------------------------------------ */

const SPIN = 40; // degrees a second while playing

/** Shared clock: where the song is, running on smoothly between the player's updates. */
function useSmoothTime(time: number, playing: boolean, length: number) {
  const base = useRef({ t: time, at: 0, playing, length });
  useLayoutEffect(() => {
    base.current = { t: time, at: performance.now(), playing, length };
  }, [time, playing, length]);
  return useCallback((ts: number) => {
    const b = base.current;
    return b.playing && b.length ? Math.min(b.t + Math.min(1.2, (ts - b.at) / 1000), b.length) : b.t;
  }, []);
}

function Vinyl({ meta, hue, playing, className = "", ring = 0.13 }: { meta: SongMeta; hue: number; playing: boolean; className?: string; ring?: number }) {
  const disc = useRef<HTMLDivElement>(null);
  const live = useRef(playing);
  useLayoutEffect(() => {
    live.current = playing;
  }, [playing]);
  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    let prev = performance.now();
    let angle = 0;
    let speed = 0;
    const frame = (ts: number) => {
      const dt = Math.min(0.1, (ts - prev) / 1000);
      prev = ts;
      const target = live.current && !still ? SPIN : 0;
      // Ease up to speed and down to a stop (~0.6 s), like a turntable.
      speed += (target - speed) * Math.min(1, dt * 4);
      if (!target && speed < 0.05) speed = 0;
      angle = (angle + speed * dt) % 360;
      if (disc.current) disc.current.style.transform = `rotate(${angle}deg)`;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className={`rounded-full bg-[#0b0b0b] shadow-[0_22px_50px_rgba(0,0,0,0.45)] ${/\babsolute\b/.test(className) ? "" : "relative"} ${className}`}>
      <div ref={disc} className="absolute inset-0 rounded-full will-change-transform" style={{ background: "repeating-radial-gradient(circle, #121212 0 2px, #1b1b1b 2px 4px)" }}>
        <div className="absolute overflow-hidden rounded-full ring-2 ring-black" style={{ inset: `${ring * 100}%` }}>
          <Cover meta={meta} hue={hue} className="h-full w-full" />
        </div>
      </div>
      {/* Light on the grooves stays still while the record turns */}
      <div
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{ background: "conic-gradient(from 30deg, transparent 0 10%, rgba(255,255,255,0.09) 16%, transparent 24% 60%, rgba(255,255,255,0.06) 66%, transparent 74%)" }}
      />
    </div>
  );
}

/**
 * A seek bar along a circle: from `start` degrees, `sweep` degrees round (negative = anticlockwise),
 * in a square box. SVG angles: 0 = right, 90 = down.
 */
function SeekArc({
  start,
  sweep,
  radius,
  time,
  length,
  playing,
  canSeek,
  onSeek,
  track,
  ink,
  knob,
  className = "",
}: {
  start: number;
  sweep: number;
  radius: number;
  time: number;
  length: number;
  playing: boolean;
  canSeek: boolean;
  onSeek: (seconds: number) => void;
  track: string;
  ink: string;
  knob: { fill: string; stroke: string };
  className?: string;
}) {
  const S = 300;
  const C = S / 2;
  const R = radius * C;
  const pt = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    return [C + R * Math.cos(a), C + R * Math.sin(a)] as const;
  };
  const arc = (p: number) => {
    const [x0, y0] = pt(start);
    const [x1, y1] = pt(start + sweep * p);
    return `M ${x0} ${y0} A ${R} ${R} 0 ${Math.abs(sweep * p) > 180 ? 1 : 0} ${sweep > 0 ? 1 : 0} ${x1} ${y1}`;
  };
  const svg = useRef<SVGSVGElement>(null);
  const fill = useRef<SVGPathElement>(null);
  const dot = useRef<SVGGElement>(null);
  const drag = useRef<number | null>(null);
  const last = useRef(0);
  const now = useSmoothTime(time, playing, length);
  const lenRef = useRef(length);
  useLayoutEffect(() => {
    lenRef.current = length;
  }, [length]);

  useEffect(() => {
    let raf = 0;
    const draw = (ts: number) => {
      const len = lenRef.current;
      const t = drag.current ?? now(ts);
      const p = len ? Math.min(1, Math.max(0, t / len)) : 0;
      fill.current?.setAttribute("d", arc(p));
      fill.current?.setAttribute("visibility", p > 0.001 ? "visible" : "hidden");
      const [x, y] = pt(start + sweep * p);
      dot.current?.setAttribute("transform", `translate(${x} ${y})`);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- geometry is fixed per mount
  }, [now]);

  const at = (e: React.PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * S - C;
    const y = ((e.clientY - box.top) / box.height) * S - C;
    const a = (Math.atan2(y, x) * 180) / Math.PI;
    let d = ((a - start) * Math.sign(sweep)) % 360;
    if (d < 0) d += 360;
    let p = d / Math.abs(sweep);
    // Off the end of the arc: stick to the end you came from instead of jumping across.
    if (p > 1) p = last.current > 0.5 ? 1 : 0;
    last.current = p;
    drag.current = p * lenRef.current;
  };

  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${S} ${S}`}
      className={`touch-none ${canSeek ? "cursor-pointer" : ""} ${className}`}
      onPointerDown={(e) => {
        if (!canSeek || !length) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        last.current = length ? time / length : 0;
        at(e);
      }}
      onPointerMove={(e) => drag.current != null && at(e)}
      onPointerUp={() => {
        if (drag.current == null) return;
        onSeek(drag.current);
        // Hold the new spot until the shared clock catches up.
        setTimeout(() => (drag.current = null), 400);
      }}
      onPointerCancel={() => (drag.current = null)}
      role="slider"
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(length)}
      aria-valuenow={Math.round(time)}
    >
      <path d={arc(1)} fill="none" stroke="transparent" strokeWidth={34} />
      <path d={arc(1)} fill="none" style={{ stroke: track }} strokeWidth={2} strokeLinecap="round" />
      <path ref={fill} d={arc(0)} fill="none" style={{ stroke: ink }} strokeWidth={2.5} strokeLinecap="round" />
      <g ref={dot}>
        <circle r={9} style={{ fill: knob.fill, stroke: knob.stroke }} strokeWidth={3} />
      </g>
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Shared state for the music screens                                  */
/* ------------------------------------------------------------------ */

function useLiked() {
  const KEY = "dechat:liked-songs";
  const [liked, setLiked] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const toggle = (fileId: string) =>
    setLiked((s) => {
      const n = new Set(s);
      if (n.has(fileId)) n.delete(fileId);
      else n.add(fileId);
      try {
        localStorage.setItem(KEY, JSON.stringify([...n].slice(-500)));
      } catch {}
      return n;
    });
  return { liked, toggle };
}

type Song = { fileId: string; title: string; duration: number | null; addedBy: string; queueId?: string };

/** Player controls for the current Duet; acts for everyone. */
function useControls(id: string) {
  const { duets, duetAction } = useChat();
  const { joined, needsTap, toggle, seek, join, unlock } = useDuet();
  const { time, duration } = useDuetClock();
  const duet = duets[id] ?? null;
  const mine = joined === id;
  const playing = mine && !!duet?.playing && !needsTap;
  const length = (mine && duration) || duet?.duration || 0;
  // Not listening on this device: show where the song was at its last change.
  const shownTime = mine ? time : (duet?.position ?? 0);
  const repeat = duet?.repeat ?? "off";
  return {
    duet,
    mine,
    playing,
    length,
    time: shownTime,
    repeat,
    play: () => (mine ? toggle(id) : join(id)),
    seek: (s: number) => mine && seek(id, s),
    next: () => duetAction(id, { action: "next" }).catch(() => {}),
    prev: () => duetAction(id, { action: "prev" }).catch(() => {}),
    shuffle: () => duetAction(id, { action: "shuffle" }).catch(() => {}),
    cycleRepeat: () => duetAction(id, { action: "repeat", mode: repeat === "off" ? "all" : repeat === "all" ? "one" : "off" }).catch(() => {}),
    /** Play this song now, for everyone. */
    playNow: async (fileId: string, queueId?: string) => {
      unlock();
      await duetAction(id, { action: "start", fileId });
      if (queueId) await duetAction(id, { action: "unqueue", itemId: queueId }).catch(() => {});
      if (!mine) join(id);
    },
  };
}

/* ------------------------------------------------------------------ */
/* 1. Library                                                          */
/* ------------------------------------------------------------------ */

type Tab = "recent" | "next" | "liked";

export function MusicLibrary({
  id,
  library,
  people,
  me,
  backHref,
  title,
  onAdd,
  children,
}: {
  id: string;
  library: DuetMedia[];
  people: User[];
  me: User;
  backHref: string;
  title: string;
  onAdd: () => void;
  /** The "add songs" controls, shown under the list. */
  children?: React.ReactNode;
}) {
  const c = useControls(id);
  const { liked, toggle: toggleLike } = useLiked();
  const [tab, setTab] = useState<Tab>("recent");
  const [query, setQuery] = useState<string | null>(null);
  const [screen, setScreen] = useState<"none" | "player" | "lyrics">("none");

  const songs: Song[] = useMemo(() => {
    const audio = library.filter((m) => m.kind === "audio");
    const list: Song[] =
      tab === "next"
        ? (c.duet?.queue ?? []).filter((q) => q.kind === "audio").map((q: QueuedSong) => ({ fileId: q.fileId, title: q.title, duration: q.duration, addedBy: q.addedBy, queueId: q.id }))
        : audio.filter((m) => tab === "recent" || liked.has(m.fileId)).map((m) => ({ fileId: m.fileId, title: m.title, duration: m.duration, addedBy: m.addedBy }));
    const q = query?.trim().toLowerCase();
    return q ? list.filter((s) => s.title.toLowerCase().includes(q)) : list;
  }, [library, tab, c.duet?.queue, liked, query]);

  const cards = useMemo(() => library.filter((m) => m.kind === "audio").slice(0, 12), [library]);
  const current = c.duet?.kind === "audio" ? c.duet : null;

  return (
    <div className="music keep-dark no-scrollbar relative h-full overflow-y-auto overscroll-contain bg-[var(--m-bg)] pb-28" style={{ color: "var(--m-ink)" }}>
      {/* Header */}
      <div className="flex items-center gap-2 px-4 pb-3 pt-[max(env(safe-area-inset-top),14px)]">
        <Link href={backHref} aria-label="Back to chat" className="grid h-9 w-9 place-items-center rounded-full hover:bg-[color-mix(in_oklab,var(--m-ink)_5%,transparent)]">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.02em]">Music</h2>
          {title !== "Music" && <p className="truncate text-[11.5px] text-[color:color-mix(in_oklab,var(--m-ink)_45%,transparent)]">{title}</p>}
        </div>
        <button onClick={() => setQuery((q) => (q == null ? "" : null))} aria-label="Search songs" className="grid h-9 w-9 place-items-center rounded-full hover:bg-[color-mix(in_oklab,var(--m-ink)_5%,transparent)]">
          <Search className="h-5 w-5" />
        </button>
        <button onClick={onAdd} aria-label="Add songs" className="grid h-9 w-9 place-items-center rounded-full hover:bg-[color-mix(in_oklab,var(--m-ink)_5%,transparent)]">
          <Plus className="h-5 w-5" />
        </button>
        <div className="flex -space-x-2">
          {[me, ...people].slice(0, 3).map((p) => (
            <Avatar key={p.id} user={p} size={26} className="rounded-full ring-2 ring-[var(--m-bg)]" />
          ))}
        </div>
      </div>
      {query != null && (
        <div className="px-5 pb-3">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search this chat's music"
            className="h-10 w-full rounded-full bg-[var(--m-sheet)] px-4 text-[14px] outline-none ring-1 ring-[color:color-mix(in_oklab,var(--m-ink)_10%,transparent)] placeholder:text-[color:color-mix(in_oklab,var(--m-ink)_35%,transparent)]"
          />
        </div>
      )}

      {/* Vertical tabs + cards */}
      <div className="flex">
        <div className="flex w-12 shrink-0 flex-col items-center justify-center gap-7 rounded-r-[28px] bg-[var(--m-rail)] py-6">
          {(
            [
              ["recent", "Recent"],
              ["next", "Up next"],
              ["liked", "Liked"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`whitespace-nowrap text-[12.5px] [writing-mode:vertical-rl] rotate-180 transition ${tab === k ? "font-semibold text-[var(--m-ink)]" : "text-[color:color-mix(in_oklab,var(--m-ink)_40%,transparent)]"}`}
              aria-pressed={tab === k}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="no-scrollbar flex min-w-0 flex-1 snap-x snap-mandatory gap-4 overflow-x-auto px-4 py-2">
          {cards.length ? (
            cards.map((m) => <SongCard key={m.fileId} song={m} liked={liked.has(m.fileId)} onLike={() => toggleLike(m.fileId)} onPlay={() => void c.playNow(m.fileId)} playing={current?.fileId === m.fileId && c.playing} />)
          ) : (
            <button onClick={onAdd} className="grid h-[230px] w-[170px] shrink-0 snap-start place-items-center rounded-[28px] border-2 border-dashed border-[color:color-mix(in_oklab,var(--m-ink)_15%,transparent)] text-center text-[13px] text-[color:color-mix(in_oklab,var(--m-ink)_45%,transparent)]">
              <span>
                <Plus className="mx-auto mb-1 h-8 w-8" />
                Add your first song
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Track list */}
      <div className="px-5 pt-6">
        <div className="flex items-center gap-4 pb-2 text-[11px] text-[color:color-mix(in_oklab,var(--m-ink)_35%,transparent)]">
          <span className="w-5 text-center">#</span>
          <span className="flex-1">Title</span>
          <Clock3 className="h-3.5 w-3.5" />
        </div>
        {songs.length ? (
          <ol>
            {songs.map((s, i) => (
              <TrackRow key={s.queueId ?? s.fileId} n={i + 1} song={s} current={current?.fileId === s.fileId} onPlay={() => void c.playNow(s.fileId, s.queueId)} />
            ))}
          </ol>
        ) : (
          <p className="py-6 text-center text-[13px] text-[color:color-mix(in_oklab,var(--m-ink)_40%,transparent)]">
            {tab === "next" ? "Nothing in Up next." : tab === "liked" ? "Tap the heart on a song to keep it here." : query ? "No songs match." : "Songs you play here show up in this list."}
          </p>
        )}
      </div>

      {children && <div className="mt-6 px-5">{children}</div>}

      {/* Mini player */}
      {current && (
        <MiniPlayer
          id={id}
          duet={current}
          onOpen={() => setScreen("player")}
        />
      )}

      {screen !== "none" &&
        current &&
        createPortal(
          screen === "player" ? (
            <NowPlaying id={id} people={people} me={me} onClose={() => setScreen("none")} onLyrics={() => setScreen("lyrics")} />
          ) : (
            <LyricsScreen id={id} onBack={() => setScreen("player")} />
          ),
          document.body,
        )}
    </div>
  );
}

function SongCard({ song, liked, onLike, onPlay, playing }: { song: DuetMedia; liked: boolean; onLike: () => void; onPlay: () => void; playing: boolean }) {
  const meta = useSongMeta(song.fileId, "audio", song.title);
  const hue = meta.tint ?? songHue(song.title);
  return (
    <div className="relative h-[230px] w-[170px] shrink-0 snap-start rounded-[28px] p-2.5 shadow-[0_14px_30px_rgba(0,0,0,0.12)]" style={{ background: `hsl(${hue} 72% 48%)` }}>
      <Cover meta={meta} hue={hue} label className="h-[170px] w-full rounded-[22px]" />
      <button
        onClick={onPlay}
        aria-label={`Play ${meta.title}`}
        className="absolute bottom-3.5 left-4 grid h-10 w-10 place-items-center rounded-full bg-white text-[var(--m-ink)] shadow-md transition active:scale-90"
      >
        {playing ? <Pause className="h-4 w-4" fill="currentColor" /> : <Play className="ml-0.5 h-4 w-4" fill="currentColor" />}
      </button>
      <button onClick={onLike} aria-label={liked ? "Unlike" : "Like"} aria-pressed={liked} className="absolute bottom-4 right-4 text-white transition active:scale-90">
        <Heart className="h-7 w-7" fill={liked ? "currentColor" : "none"} />
      </button>
    </div>
  );
}

function TrackRow({ n, song, current, onPlay }: { n: number; song: Song; current: boolean; onPlay: () => void }) {
  const meta = useSongMeta(song.fileId, "audio", song.title);
  return (
    <li>
      <button onClick={onPlay} className={`flex w-full items-center gap-4 rounded-xl py-3 text-left transition active:bg-[color-mix(in_oklab,var(--m-ink)_5%,transparent)] ${current ? "font-semibold" : ""}`}>
        <span className="w-5 text-center text-[12.5px] tabular-nums text-[color:color-mix(in_oklab,var(--m-ink)_45%,transparent)]">{current ? <Play className="mx-auto h-3 w-3 text-[var(--m-ink)]" fill="currentColor" /> : n}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px]">{meta.title}</span>
          {meta.artist && <span className="block truncate text-[11.5px] font-normal text-[color:color-mix(in_oklab,var(--m-ink)_45%,transparent)]">{meta.artist}</span>}
        </span>
        <span className="text-[12.5px] font-normal tabular-nums text-[color:color-mix(in_oklab,var(--m-ink)_55%,transparent)]">{song.duration ? clock(song.duration) : ""}</span>
      </button>
    </li>
  );
}

function MiniPlayer({ id, duet, onOpen }: { id: string; duet: Duet; onOpen: () => void }) {
  const c = useControls(id);
  const meta = useSongMeta(duet.fileId, duet.kind, duet.title);
  const hue = meta.tint ?? songHue(duet.title);
  const p = c.length ? Math.min(1, c.time / c.length) : 0;
  return (
    <div className="fixed inset-x-0 bottom-[max(env(safe-area-inset-bottom),10px)] z-20 mx-auto w-[calc(100%-24px)] max-w-md">
      <div className="relative flex items-center gap-3 overflow-hidden rounded-[14px] bg-[var(--m-mini)] p-2 pr-3 shadow-[0_10px_30px_rgba(0,0,0,0.18)]">
        <button onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label="Open the player">
          <Cover meta={meta} hue={hue} className="h-10 w-10 shrink-0 rounded-[8px]" />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-semibold text-[var(--m-ink)]">{meta.title}</span>
            <span className="block truncate text-[11px] text-[color:color-mix(in_oklab,var(--m-ink)_50%,transparent)]">{meta.artist || "deChat Duet"}</span>
          </span>
        </button>
        <button onClick={c.play} aria-label={c.playing ? "Pause for everyone" : "Play"} className="grid h-9 w-9 place-items-center text-[color:color-mix(in_oklab,var(--m-ink)_60%,transparent)] active:scale-90">
          {c.playing ? <Pause className="h-5 w-5" fill="currentColor" /> : <Play className="ml-0.5 h-5 w-5" fill="currentColor" />}
        </button>
        <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[color-mix(in_oklab,var(--m-ink)_10%,transparent)]">
          <span className="block h-full bg-[var(--m-ink)] transition-[width] duration-1000 ease-linear" style={{ width: `${p * 100}%` }} />
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 2. Now playing                                                      */
/* ------------------------------------------------------------------ */

function NowPlaying({ id, people, me, onClose, onLyrics }: { id: string; people: User[]; me: User; onClose: () => void; onLyrics: () => void }) {
  const c = useControls(id);
  const { duetAction } = useChat();
  const { leave } = useDuet();
  const [menu, setMenu] = useState(false);
  const duet = c.duet!;
  const meta = useSongMeta(duet.fileId, duet.kind, duet.title);
  const hue = meta.tint ?? songHue(duet.title);
  const timeLabel = useRef<HTMLSpanElement>(null);
  const now = useSmoothTime(c.time, c.playing, c.length);
  useEffect(() => {
    let raf = 0;
    let last = -1;
    const tick = (ts: number) => {
      const s = Math.floor(now(ts));
      if (s !== last && timeLabel.current) timeLabel.current.textContent = clock((last = s));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [now]);
  useEscape(onClose);
  const swipe = useSwipeUp(onLyrics);
  const here = people.filter((p) => duet.listeners.includes(p.id));

  return (
    <div className="music keep-dark fixed inset-0 z-[60] flex select-none flex-col overflow-hidden bg-[var(--m-bg2)] animate-[sheet-up_260ms_ease-out]" style={{ color: "var(--m-ink)" }}>
      <DuetReactions conversationId={id} rise={-380} />

      {/* Top bar */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),14px)]">
        <button onClick={onClose} aria-label="Close the player" className="grid h-10 w-10 place-items-center rounded-full active:bg-[color-mix(in_oklab,var(--m-ink)_5%,transparent)]">
          <ChevronDown className="h-6 w-6" />
        </button>
        <button onClick={() => setMenu(true)} aria-label="Up next and options" className="grid h-10 w-10 place-items-center rounded-full active:bg-[color-mix(in_oklab,var(--m-ink)_5%,transparent)]">
          <ListMusic className="h-6 w-6" />
        </button>
      </div>

      {/* Record + curved seek bar */}
      <div className="relative z-10 mx-auto mt-[max(2vh,calc(16vh-60px))] w-[min(82vw,48dvh,360px)]">
        <div className="relative aspect-square w-full">
        {/* The colour card: the song's cover, the artist's name in big letters */}
        <div className="absolute bottom-[24%] left-1/2 top-[-100dvh] w-[78%] -translate-x-1/2 overflow-hidden rounded-b-[999px]" style={{ background: `hsl(${hue} 70% 42%)` }}>
          {meta.cover && (
            // eslint-disable-next-line @next/next/no-img-element -- album art
            <img src={meta.cover} alt="" className="absolute inset-0 h-full w-full scale-110 object-cover opacity-70 blur-[1px]" />
          )}
          <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, hsl(${hue} 70% 35% / 0.55), hsl(${hue} 75% 38% / 0.85))` }} />
          
        </div>

          <p className="pointer-events-none absolute inset-x-[14%] top-[-4%] line-clamp-2 text-center font-serif text-[34px] font-black uppercase leading-[0.92] tracking-[-0.02em] text-white/40">
            {(meta.artist || meta.title).slice(0, 28)}
          </p>
          <Vinyl meta={meta} hue={hue} playing={c.playing} className="absolute inset-[16%]" ring={0.12} />
          <SeekArc
            className="absolute inset-0 h-full w-full"
            start={180}
            sweep={-180}
            radius={0.92}
            time={c.time}
            length={c.length}
            playing={c.playing}
            canSeek={c.mine}
            onSeek={c.seek}
            track="color-mix(in oklab, var(--m-ink) 14%, transparent)"
            ink="var(--m-ink)"
            knob={{ fill: "var(--m-bg)", stroke: "var(--m-ink)" }}
          />
        </div>
        <p className="-mt-3 text-center text-[11px] tabular-nums text-[color:color-mix(in_oklab,var(--m-ink)_50%,transparent)]">
          <span ref={timeLabel}>{clock(c.time)}</span> / {c.length ? clock(c.length) : "–:––"}
        </p>
      </div>

      <div className="relative z-10 mt-auto px-6 pb-3">
        <p className="truncate text-center text-[19px] font-semibold tracking-[-0.01em]">{meta.title}</p>
        <p className="mt-0.5 truncate text-center text-[12.5px] text-[color:color-mix(in_oklab,var(--m-ink)_50%,transparent)]">
          {meta.artist || "deChat Duet"}
          {here.length ? ` · with ${here.map((p) => p.name.split(" ")[0]).join(", ")}` : ""}
        </p>
        <Controls c={c} dark={false} />
        <div className="mt-3 flex justify-center gap-0.5">
          {DUET_REACTIONS.map((e) => (
            <button key={e} onClick={() => duetAction(id, { action: "react", emoji: e }).catch(() => {})} aria-label={`React ${reactionLabel(e)}`} className="grid h-9 w-9 place-items-center rounded-full transition active:scale-125">
              <ReactionIcon emoji={e} className="h-5 w-5" />
            </button>
          ))}
        </div>
      </div>

      {/* Pull-up Lyrics tab */}
      <button
        onClick={onLyrics}
        {...swipe}
        className="relative z-10 mx-3 flex h-[64px] shrink-0 flex-col items-center rounded-t-[32px] bg-[var(--m-tab)] pt-3.5 text-white"
        aria-label="Show lyrics"
      >
        <span className="text-[13px] italic tracking-wide text-white/85">Lyrics</span>
        <span className="mt-auto mb-[max(env(safe-area-inset-bottom),10px)] h-1 w-24 rounded-full bg-white/70" />
      </button>

      {menu && (
        <PlayerMenu
          id={id}
          me={me}
          people={people}
          onClose={() => setMenu(false)}
          onStop={() => {
            leave();
            onClose();
          }}
          onEnd={() => {
            leave();
            duetAction(id, { action: "stop" }).catch(() => {});
            onClose();
          }}
        />
      )}
    </div>
  );
}

/** shuffle · previous · play/pause · next · repeat (or share on the lyrics screen). */
function Controls({ c, dark, share }: { c: ReturnType<typeof useControls>; dark: boolean; share?: () => void }) {
  const dim = dark ? "text-white/80" : "text-[color:color-mix(in_oklab,var(--m-ink)_70%,transparent)]";
  return (
    <div className="mt-5 flex items-center justify-between px-2">
      {share ? (
        <button onClick={c.cycleRepeat} aria-label={`Repeat: ${c.repeat}`} className={`grid h-11 w-11 place-items-center ${c.repeat === "off" ? (dark ? "text-white/45" : "text-[color:color-mix(in_oklab,var(--m-ink)_35%,transparent)]") : dim}`}>
          <RepeatIcon mode={c.repeat} className="h-5 w-5" />
        </button>
      ) : (
        <button onClick={c.shuffle} aria-label="Shuffle Up next" disabled={(c.duet?.queue.length ?? 0) < 2} className={`grid h-11 w-11 place-items-center ${dim} disabled:opacity-30`}>
          <Shuffle className="h-5 w-5" />
        </button>
      )}
      <button onClick={c.prev} aria-label="Previous" className={`grid h-11 w-11 place-items-center ${dim} active:scale-90`}>
        <SkipBack className="h-6 w-6" fill="currentColor" />
      </button>
      <button
        onClick={c.play}
        aria-label={!c.mine ? "Listen" : c.playing ? "Pause for everyone" : "Play for everyone"}
        className={`grid h-14 w-14 place-items-center rounded-full shadow-lg transition active:scale-95 ${dark ? "bg-white text-[#141414]" : "bg-[var(--m-ink)] text-[var(--m-on-ink)]"}`}
      >
        {c.playing ? <Pause className="h-6 w-6" fill="currentColor" /> : <Play className="ml-1 h-6 w-6" fill="currentColor" />}
      </button>
      <button onClick={c.next} aria-label="Next" disabled={!c.duet?.queue.length && c.repeat !== "all"} className={`grid h-11 w-11 place-items-center ${dim} active:scale-90 disabled:opacity-30`}>
        <SkipForward className="h-6 w-6" fill="currentColor" />
      </button>
      {share ? (
        <button onClick={share} aria-label="Share" className={`grid h-11 w-11 place-items-center ${dim}`}>
          <Share2 className="h-5 w-5" />
        </button>
      ) : (
        <button onClick={c.cycleRepeat} aria-label={`Repeat: ${c.repeat}`} className={`grid h-11 w-11 place-items-center ${c.repeat === "off" ? "text-[color:color-mix(in_oklab,var(--m-ink)_35%,transparent)]" : "text-[var(--m-ink)]"}`}>
          <RepeatIcon mode={c.repeat} className="h-5 w-5" />
        </button>
      )}
    </div>
  );
}

/** Up next and the Duet's options, from the ≡ button. */
function PlayerMenu({ id, me, people, onClose, onStop, onEnd }: { id: string; me: User; people: User[]; onClose: () => void; onStop: () => void; onEnd: () => void }) {
  const { duets, duetAction } = useChat();
  const duet = duets[id];
  const [called, setCalled] = useState(false);
  const away = people.filter((p) => !duet?.listeners.includes(p.id));
  const nameOf = (uid: string) => (uid === me.id ? "you" : (people.find((p) => p.id === uid)?.name.split(" ")[0] ?? "someone"));
  useEscape(onClose);
  return (
    <div className="fixed inset-0 z-[70] flex items-end bg-[color-mix(in_oklab,var(--m-ink)_40%,transparent)]" onClick={onClose}>
      <div className="max-h-[75vh] w-full overflow-y-auto rounded-t-[28px] bg-[var(--m-sheet)] p-5 pb-[max(env(safe-area-inset-bottom),20px)] animate-[sheet-up_220ms_ease-out]" style={{ color: "var(--m-ink)" }} onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[color-mix(in_oklab,var(--m-ink)_15%,transparent)]" />
        <h3 className="text-[15px] font-semibold">Up next</h3>
        {duet?.queue.length ? (
          <ol className="mt-2">
            {duet.queue.map((q, i) => (
              <li key={q.id} className="flex items-center gap-3 border-b border-[color:color-mix(in_oklab,var(--m-ink)_5%,transparent)] py-2.5">
                <span className="w-5 text-center text-[12px] tabular-nums text-[color:color-mix(in_oklab,var(--m-ink)_40%,transparent)]">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px]">{q.title}</span>
                  <span className="text-[11px] text-[color:color-mix(in_oklab,var(--m-ink)_45%,transparent)]">Added by {nameOf(q.addedBy)}</span>
                </span>
                {i > 0 && (
                  <button onClick={() => duetAction(id, { action: "move", itemId: q.id, to: 0 }).catch(() => {})} className="rounded-full px-2.5 py-1 text-[12px] ring-1 ring-[color:color-mix(in_oklab,var(--m-ink)_10%,transparent)]">
                    Play next
                  </button>
                )}
                <button onClick={() => duetAction(id, { action: "unqueue", itemId: q.id }).catch(() => {})} aria-label={`Remove ${q.title}`} className="grid h-8 w-8 place-items-center rounded-full text-[color:color-mix(in_oklab,var(--m-ink)_40%,transparent)]">
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-1 text-[13px] text-[color:color-mix(in_oklab,var(--m-ink)_45%,transparent)]">Nothing up next.</p>
        )}
        <div className="mt-5 grid gap-2">
          {away.length > 0 && (
            <button
              disabled={called}
              onClick={() => {
                setCalled(true);
                duetAction(id, { action: "call" }).catch(() => setCalled(false));
              }}
              className="h-11 rounded-2xl bg-[color-mix(in_oklab,var(--m-ink)_5%,transparent)] text-[14px] font-medium disabled:opacity-50"
            >
              <BellRing className="mr-1.5 inline h-4 w-4 -translate-y-px" />{called ? "Called" : `Call ${away.length === 1 ? away[0].name.split(" ")[0] : "everyone"} in`}
            </button>
          )}
          <button onClick={onStop} className="h-11 rounded-2xl bg-[color-mix(in_oklab,var(--m-ink)_5%,transparent)] text-[14px] font-medium">
            Stop on this device
          </button>
          <button onClick={onEnd} className="h-11 rounded-2xl bg-red-500/10 text-[14px] font-semibold text-red-600">
            End for everyone
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 3. Lyrics                                                           */
/* ------------------------------------------------------------------ */

type Lyrics = { synced: { t: number; line: string }[] | null; plain: string | null; source: string | null };
const lyricsCache = new Map<string, Lyrics | "none">();

function useLyrics(fileId: string, meta: SongMeta, duration: number | null) {
  const key = `${fileId}|${meta.artist}|${meta.title}`;
  const [state, setState] = useState<{ key: string; data: Lyrics | "none" | "loading" | "error" }>(() => ({ key, data: lyricsCache.get(key) ?? "loading" }));
  useEffect(() => {
    const hit = lyricsCache.get(key);
    if (hit) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- cached answer for this song
      setState({ key, data: hit });
      return;
    }
    setState({ key, data: "loading" });
    const ctl = new AbortController();
    const q = new URLSearchParams({ title: meta.title, artist: meta.artist, ...(duration ? { duration: String(Math.round(duration)) } : {}) });
    fetch(`/api/lyrics?${q}`, { signal: ctl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<Lyrics>) : Promise.reject(new Error(String(r.status)))))
      .then((l) => {
        const v = l.synced?.length || l.plain ? l : "none";
        lyricsCache.set(key, v);
        setState({ key, data: v });
      })
      .catch((e) => (e as Error).name !== "AbortError" && setState({ key, data: "error" }));
    return () => ctl.abort();
  }, [key, meta.title, meta.artist, duration]);
  return state.key === key ? state.data : "loading";
}

function LyricsScreen({ id, onBack }: { id: string; onBack: () => void }) {
  const c = useControls(id);
  const duet = c.duet!;
  const meta = useSongMeta(duet.fileId, duet.kind, duet.title);
  const hue = meta.tint ?? songHue(duet.title);
  const lyrics = useLyrics(duet.fileId, meta, duet.duration);
  const now = useSmoothTime(c.time, c.playing, c.length);
  const [line, setLine] = useState(-1);
  const synced = typeof lyrics === "object" && lyrics.synced?.length ? lyrics.synced : null;
  useEscape(onBack);

  // Which line is being sung (checked every frame; re-renders only when it changes).
  useEffect(() => {
    if (!synced) return;
    let raf = 0;
    const tick = (ts: number) => {
      const t = now(ts) + 0.25; // a hair early, so the line lands with the voice
      let i = -1;
      for (let k = 0; k < synced.length && synced[k].t <= t; k++) i = k;
      setLine((prev) => (prev === i ? prev : i));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [synced, now]);

  const share = () => {
    const text = `${meta.title}${meta.artist ? ` — ${meta.artist}` : ""} · listening on deChat`;
    if (navigator.share) navigator.share({ title: meta.title, text }).catch(() => {});
    else navigator.clipboard?.writeText(text).catch(() => {});
  };

  return (
    <div className="keep-dark fixed inset-0 z-[61] flex select-none flex-col overflow-hidden bg-[#140f0f] text-white animate-[fade-in_220ms_ease-out]">
      {/* Background: the cover, blurred and darkened */}
      {meta.cover && (
        // eslint-disable-next-line @next/next/no-img-element -- album art
        <img src={meta.cover} alt="" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-45 blur-2xl" />
      )}
      <div className="absolute inset-0" style={{ background: `radial-gradient(120% 80% at 70% 30%, hsl(${hue} 60% 25% / 0.35), #0d0a0a 75%)` }} />

      <div className="relative z-10 flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),14px)]">
        <button onClick={onBack} aria-label="Back to the player" className="grid h-10 w-10 place-items-center rounded-full active:bg-white/10">
          <ChevronDown className="h-6 w-6 rotate-180" />
        </button>
        <p className="text-[13px] italic text-white/80">Lyrics</p>
        <span className="h-10 w-10" />
      </div>

      {/* Record at the left edge, ring + seek around it */}
      <div className="pointer-events-none absolute left-0 top-1/2 z-10 aspect-square w-[78vw] max-w-[360px] -translate-x-[58%] -translate-y-[58%]">
        <div className="absolute inset-[8%] rounded-full" style={{ boxShadow: `0 0 0 10px hsl(${hue} 75% 45%)` }} />
        <Vinyl meta={meta} hue={hue} playing={c.playing} className="absolute inset-[8%]" ring={0.1} />
        <SeekArc
          className="pointer-events-auto absolute inset-0 h-full w-full"
          start={-80}
          sweep={160}
          radius={0.98}
          time={c.time}
          length={c.length}
          playing={c.playing}
          canSeek={c.mine}
          onSeek={c.seek}
          track="rgba(255,255,255,0.18)"
          ink="#ffffff"
          knob={{ fill: "#141414", stroke: "#ffffff" }}
        />
      </div>

      {/* Words */}
      <div className="relative z-10 ml-[38vw] mr-5 flex min-h-0 flex-1 items-center sm:ml-[300px]">
        {lyrics === "loading" ? (
          <p className="text-[15px] text-white/50">Finding the lyrics…</p>
        ) : lyrics === "none" || lyrics === "error" ? (
          <div>
            <p className="text-[20px] font-semibold leading-snug">{meta.title}</p>
            <p className="mt-2 text-[14px] text-white/50">{lyrics === "error" ? "Lyrics can't be reached right now." : "No lyrics found for this song."}</p>
          </div>
        ) : synced ? (
          <SyncedLines lines={synced} current={line} onSeek={c.mine ? (t) => c.seek(t) : undefined} />
        ) : (
          <div className="no-scrollbar max-h-full overflow-y-auto whitespace-pre-line py-10 text-[17px] leading-relaxed text-white/80">{lyrics.plain}</div>
        )}
      </div>

      <div className="relative z-10 px-6 pb-[max(env(safe-area-inset-bottom),18px)]">
        <p className="truncate text-center text-[17px] font-medium">{meta.title}</p>
        <Controls c={c} dark share={share} />
        {typeof lyrics === "object" && lyrics.source && <p className="mt-2 text-center text-[10px] text-white/30">Lyrics: {lyrics.source}</p>}
      </div>
    </div>
  );
}

/** The current line big in the middle, the ones around it fading; glides as the song goes. */
function SyncedLines({ lines, current, onSeek }: { lines: { t: number; line: string }[]; current: number; onSeek?: (t: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const el = list.current?.children[Math.max(0, current)] as HTMLElement | undefined;
    const h = box.current?.clientHeight ?? 0;
    if (el) setOffset(h / 2 - (el.offsetTop + el.offsetHeight / 2));
  }, [current, lines]);
  return (
    <div ref={box} className="relative h-full w-full overflow-hidden" style={{ maskImage: "linear-gradient(transparent, black 22%, black 78%, transparent)", WebkitMaskImage: "linear-gradient(transparent, black 22%, black 78%, transparent)" }}>
      <div ref={list} className="transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]" style={{ transform: `translateY(${offset}px)` }}>
        {lines.map((l, i) => {
          const d = Math.abs(i - current);
          return (
            <button
              key={`${l.t}-${i}`}
              onClick={() => onSeek?.(l.t)}
              disabled={!onSeek}
              className={`block w-full py-2 text-left font-medium leading-snug transition-all duration-500 ${
                i === current ? "text-[24px] text-white" : d === 1 ? "text-[17px] text-white/45" : "text-[16px] text-white/25"
              }`}
            >
              {l.line || <Music className="h-5 w-5 opacity-60" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function useEscape(fn: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && fn();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [fn]);
}

/** Swipe up on the Lyrics tab opens it (a tap works too). */
function useSwipeUp(fn: () => void) {
  const y = useRef<number | null>(null);
  return {
    onPointerDown: (e: React.PointerEvent) => (y.current = e.clientY),
    onPointerUp: (e: React.PointerEvent) => {
      if (y.current != null && y.current - e.clientY > 30) fn();
      y.current = null;
    },
  };
}
