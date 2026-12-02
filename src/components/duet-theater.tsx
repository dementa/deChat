"use client";

import { ChevronLeft, CornerUpLeft, DoorOpen, Hand, Maximize, MessageCircle, MessageCircleOff, Pause, PictureInPicture2, Play, RotateCcw, Send, SkipForward, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Avatar } from "./avatar";
import { useChat, useDuetPeople } from "./chat-store";
import { DuetReactions, DuetScreen, getVideo, useDuet, useDuetClock, videoTools } from "./duet";
import { ReactionIcon, reactionLabel } from "./reaction-icon";
import { VideoBar } from "./video-bar";
import { DUET_REACTIONS, type DuetComment, type User } from "@/lib/types";

const HIDE_AFTER_MS = 3500;
const DOUBLE_TAP_MS = 280;

type FsDoc = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };

/**
 * deChat Live: watching a Duet video together, like a live stream. The picture fills the box
 * and everything floats over it — the chat rising up the bottom-left ("Tracy joined", comments),
 * reactions floating up (double-tap = ♥), a Say something… bar, and slim controls that fade.
 * Comments are the Duet's own live chat: end-to-end encrypted, not saved with the chat's messages,
 * and gone when the Duet ends. Tap one to reply to it.
 *
 *   mode "full":   the whole screen (landscape on phones). Layers: backdrop z44 < YouTube z45 < overlay z46.
 *   mode "inline": inside the Duet page, same overlay, a smaller feed; the full-screen button opens "full".
 */
export function DuetTheater({ id, onClose }: { id: string; onClose: () => void }) {
  return <DuetLive id={id} mode="full" onClose={onClose} />;
}

export function DuetLive({ id, mode, onClose, onExpand }: { id: string; mode: "full" | "inline"; onClose?: () => void; onExpand?: () => void }) {
  const full = mode === "full";
  const { me, duets, duetAction, duetChat, sendDuetComment } = useChat();
  const { joined, needsTap, toggle, seek } = useDuet();
  const { time, duration } = useDuetClock();
  const { label, people, room } = useDuetPeople(id);
  const duet = duets[id];
  const mine = joined === id;
  const playing = mine && !!duet?.playing && !needsTap;
  const len = (mine && duration) || duet?.duration || 0;
  const youtube = duet?.kind === "youtube";
  const [shown, setShown] = useState(true);
  const [chatOn, setChatOn] = useState(true);
  const [draft, setDraft] = useState("");
  const [typing, setTyping] = useState(false);
  const [muted, setMuted] = useState(() => (typeof window !== "undefined" ? getVideo().muted : false));
  const timeLabel = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const tapTimer = useRef<number | undefined>(undefined);
  const lastTap = useRef(0);
  const close = useCallback(() => onClose?.(), [onClose]);

  /** Show the controls, then fade them after a few quiet seconds. */
  const poke = useCallback(() => {
    setShown(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShown(false), HIDE_AFTER_MS);
  }, []);

  // Full: the whole page goes full screen (YouTube's box lives on <body>), landscape if possible.
  useEffect(() => {
    if (!full) return;
    const doc = document as FsDoc;
    const root = document.documentElement as FsEl;
    const enter = root.requestFullscreen?.bind(root) ?? (root.webkitRequestFullscreen ? async () => root.webkitRequestFullscreen!() : null);
    Promise.resolve(enter?.())
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.("landscape"))
      .catch(() => {});
    let wasFull = false;
    const onChange = () => {
      const on = !!(doc.fullscreenElement || doc.webkitFullscreenElement);
      if (wasFull && !on) close();
      wasFull = on;
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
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
  }, [full, close]);

  useEffect(() => {
    timer.current = window.setTimeout(() => setShown(false), HIDE_AFTER_MS);
    return () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(tapTimer.current);
    };
  }, []);

  // The live chat (every Duet has one, groups too).
  const hasChat = true;
  const comments = duetChat[id];
  const [replyTo, setReplyTo] = useState<DuetComment | null>(null);
  const [sendError, setSendError] = useState("");

  useEffect(() => {
    if (full && duet === null) close();
  }, [full, duet, close]);

  if (!duet) return null;
  const here = people.filter((p) => duet.listeners.includes(p.id));
  const picker = duet.startedBy === me.id ? me : people.find((p) => p.id === duet.startedBy);
  const react = (emoji: string) => duetAction(id, { action: "react", emoji }).catch(() => {});

  /** One tap: controls on/off. Two quick taps: ♥ (like a live stream). */
  const tap = () => {
    const now = Date.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      window.clearTimeout(tapTimer.current);
      react("❤️");
      return;
    }
    lastTap.current = now;
    tapTimer.current = window.setTimeout(() => (shown ? setShown(false) : poke()), DOUBLE_TAP_MS);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    const answering = replyTo;
    setDraft("");
    setReplyTo(null);
    setSendError("");
    sendDuetComment(id, text, answering?.id).catch((err) => {
      setDraft(text);
      setReplyTo(answering);
      setSendError(err instanceof Error ? err.message : "Couldn't send that");
    });
  };

  const controls = shown || !playing;
  const btn = "grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/90 transition hover:bg-white/10 active:scale-90 disabled:opacity-30";
  const glass = "bg-black/40 ring-1 ring-white/10 backdrop-blur-md";

  const nameOf = (uid: string) => (uid === me.id ? "You" : (people.find((p) => p.id === uid)?.name.split(" ")[0] ?? "Someone"));
  const typeBar = hasChat && (
    <form onSubmit={submit} className={`relative flex h-11 min-w-0 flex-1 items-center rounded-full pl-4 pr-1 ${glass} focus-within:ring-white/30`}>
      {(replyTo || sendError) && (
        <div className={`absolute bottom-full left-0 right-0 mb-1.5 flex items-center gap-2 rounded-2xl px-3 py-1.5 text-[12px] ${glass}`}>
          {sendError ? (
            <span className="flex-1 text-red-200">{sendError}</span>
          ) : (
            <>
              <CornerUpLeft className="h-3.5 w-3.5 shrink-0 text-white/60" />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-semibold">{nameOf(replyTo!.userId)}</span> <span className="text-white/65">{replyTo!.text}</span>
              </span>
            </>
          )}
          <button type="button" onClick={() => (setReplyTo(null), setSendError(""))} aria-label="Cancel reply" className="grid h-6 w-6 shrink-0 place-items-center rounded-full hover:bg-white/10">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => setTyping(true)}
        onBlur={() => setTyping(false)}
        placeholder={replyTo ? `Reply to ${nameOf(replyTo.userId)}…` : "Say something…"}
        maxLength={500}
        enterKeyHint="send"
        className="min-w-0 flex-1 bg-transparent text-[14.5px] text-white placeholder:text-white/50 focus:outline-none"
      />
      {draft.trim() && (
        <button type="submit" aria-label="Send" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-black animate-[pop-in_150ms_ease-out]">
          <Send className="h-4 w-4" />
        </button>
      )}
    </form>
  );
  const reactions = (
    <div className={`flex shrink-0 items-center gap-1 ${typing ? "hidden sm:flex" : ""}`}>
      {DUET_REACTIONS.map((emoji, i) => (
        <button
          key={emoji}
          onClick={() => react(emoji)}
          aria-label={`React ${reactionLabel(emoji)}`}
          className={`h-11 w-11 place-items-center rounded-full transition active:scale-125 ${glass} ${i < 3 ? "grid" : "hidden sm:grid"}`}
        >
          <ReactionIcon emoji={emoji} className="h-5 w-5" />
        </button>
      ))}
    </div>
  );

  const overlay = (
    <div className={`keep-dark ${full ? "fixed z-[46]" : "absolute z-10"} inset-0 select-none overflow-hidden text-white`}>
      <button aria-label={shown ? "Hide controls" : "Show controls"} onClick={tap} className="absolute inset-0 h-full w-full cursor-default" />

      <DuetReactions conversationId={id} rise={full ? -360 : -200} />

      {mine && !playing && (
        <button
          onClick={() => toggle(id)}
          aria-label="Play for everyone"
          className={`absolute left-1/2 top-1/2 grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full transition active:scale-95 animate-[pop-in_180ms_ease-out] ${glass} ${full ? "h-[72px] w-[72px]" : "h-14 w-14"}`}
        >
          <Play className={full ? "ml-1 h-8 w-8" : "ml-0.5 h-6 w-6"} fill="currentColor" />
        </button>
      )}

      {/* Top: what's on and who picked it · who's watching, full screen / close. Always there, like a live. */}
      <div className={`pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 bg-gradient-to-b from-black/60 to-transparent ${full ? "px-[max(env(safe-area-inset-left),12px)] pb-8 pt-[max(env(safe-area-inset-top),12px)]" : "px-2.5 pb-6 pt-2.5"}`}>
        <div className={`pointer-events-auto flex min-w-0 max-w-[62%] items-center gap-2 rounded-full py-1 pl-1 pr-3.5 ${glass}`}>
          {full && (
            <button onClick={close} aria-label="Exit full screen" className="grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-white/10">
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}
          {picker && <Avatar user={picker} size={full ? 34 : 28} className="rounded-full" />}
          <div className="min-w-0">
            <p className={`truncate font-semibold leading-tight ${full ? "text-[14px]" : "text-[12.5px]"}`}>{duet.title}</p>
            <p className="truncate text-[11px] leading-tight text-white/65">{room ? room.name : label ? `with ${label}` : "Duet"}</p>
          </div>
        </div>
        <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
          <div className={`flex items-center gap-1.5 rounded-full py-1 pl-1 pr-2.5 ${glass}`}>
            <div className="flex -space-x-2">
              {[me, ...here].slice(0, 3).map((p) => (
                <Avatar key={p.id} user={p} size={full ? 26 : 22} className="rounded-full ring-2 ring-black/60" />
              ))}
            </div>
            <span className="text-[12.5px] font-semibold tabular-nums">{here.length + (mine ? 1 : 0)}</span>
          </div>
          {full ? (
            <button onClick={close} aria-label="Close" className={`grid h-9 w-9 place-items-center rounded-full ${glass}`}>
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Bottom: live comments, then the controls (they fade), then (full) the Type… bar */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 flex flex-col bg-gradient-to-t from-black/70 via-black/25 to-transparent ${
          full ? "px-[max(env(safe-area-inset-left),12px)] pb-[max(env(safe-area-inset-bottom),10px)] pt-16" : "px-2.5 pb-1.5 pt-10"
        }`}
      >
        {hasChat && chatOn && <LiveComments me={me} people={people} listeners={duet.listeners} items={comments} compact={!full} onReply={setReplyTo} />}

        <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${controls ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
          <div className="overflow-hidden">
            <div className="pointer-events-auto mt-1 flex items-center gap-0.5 sm:gap-1.5" onPointerDown={poke}>
              <button onClick={() => toggle(id)} aria-label={playing ? "Pause for everyone" : "Play for everyone"} className={btn}>
                {playing ? <Pause className="h-5 w-5" fill="currentColor" /> : <Play className="ml-0.5 h-5 w-5" fill="currentColor" />}
              </button>
              {full && (
                <button onClick={() => seek(id, Math.max(0, time - 10))} disabled={!mine} aria-label="Back 10 seconds" className={btn}>
                  <RotateCcw className="h-[18px] w-[18px]" />
                </button>
              )}
              <span ref={timeLabel} className="shrink-0 px-1 text-[11px] tabular-nums text-white/85" />
              <VideoBar time={mine ? time : 0} length={len} playing={playing} disabled={!mine} label={timeLabel} onCommit={(to) => seek(id, to)} />
              {duet.queue.length > 0 && (
                <button onClick={() => duetAction(id, { action: "next" }).catch(() => {})} aria-label="Next" className={btn}>
                  <SkipForward className="h-[18px] w-[18px]" fill="currentColor" />
                </button>
              )}
              {hasChat && (
                <button onClick={() => setChatOn((v) => !v)} aria-label={chatOn ? "Hide comments" : "Show comments"} className={btn}>
                  {chatOn ? <MessageCircle className="h-[18px] w-[18px]" /> : <MessageCircleOff className="h-[18px] w-[18px]" />}
                </button>
              )}
              {!youtube && (
                <button
                  onClick={() => {
                    const v = getVideo();
                    v.muted = !v.muted;
                    setMuted(v.muted);
                  }}
                  aria-label={muted ? "Sound on" : "Mute on this device"}
                  className={btn}
                >
                  {muted ? <VolumeX className="h-[18px] w-[18px]" /> : <Volume2 className="h-[18px] w-[18px]" />}
                </button>
              )}
              {!youtube && (
                <button onClick={() => videoTools().pip()} aria-label="Floating window" title="Floating window" className={btn}>
                  <PictureInPicture2 className="h-[18px] w-[18px]" />
                </button>
              )}
              {!full && onExpand && (
                <button onClick={onExpand} aria-label="Full screen" className={btn}>
                  <Maximize className="h-[18px] w-[18px]" />
                </button>
              )}
            </div>
          </div>
        </div>

        {full && (
          <div className="pointer-events-auto mt-1.5 flex items-center gap-2">
            {typeBar || <div className="flex-1" />}
            {reactions}
          </div>
        )}
      </div>
    </div>
  );

  if (full)
    return createPortal(
      <>
        <div className="keep-dark fixed inset-0 z-[44] flex items-center justify-center bg-black">
          <DuetScreen youtube={youtube} className="h-full w-full" />
        </div>
        {overlay}
      </>,
      document.body,
    );

  // Inline: the video with everything floating over it; the Type… bar and reactions under it.
  return (
    <div>
      <div className="relative aspect-video w-full overflow-hidden rounded-[18px] bg-black">
        <DuetScreen youtube={youtube} className="absolute inset-0 h-full w-full" />
        {overlay}
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        {typeBar || <div className="flex-1" />}
        {reactions}
      </div>
    </div>
  );
}

type Line =
  | { key: string; at: number; kind: "msg"; user: Pick<User, "id" | "name" | "avatar">; c: DuetComment }
  | { key: string; at: number; kind: "joined" | "left"; user: Pick<User, "id" | "name" | "avatar"> };

/** The live feed: the newest few, fading out at the top as new ones push in. */
function LiveComments({
  me,
  people,
  listeners,
  items,
  compact,
  onReply,
}: {
  me: User;
  people: User[];
  listeners: string[];
  items: DuetComment[] | undefined;
  compact: boolean;
  onReply: (c: DuetComment) => void;
}) {
  const [events, setEvents] = useState<Line[]>([]);
  const prev = useRef<string[] | null>(null);
  const userOf = useCallback((uid: string) => (uid === me.id ? me : people.find((p) => p.id === uid)), [me, people]);

  // "Tracy joined" / "Tracy left", like a live.
  const key = listeners.join(",");
  useEffect(() => {
    const now = listeners;
    const before = prev.current;
    prev.current = now;
    if (!before) return;
    const lines: Line[] = [];
    for (const uid of now)
      if (!before.includes(uid) && uid !== me.id) {
        const u = userOf(uid);
        if (u) lines.push({ key: `j-${uid}-${Date.now()}`, at: Date.now(), kind: "joined", user: u });
      }
    for (const uid of before)
      if (!now.includes(uid) && uid !== me.id) {
        const u = userOf(uid);
        if (u) lines.push({ key: `l-${uid}-${Date.now()}`, at: Date.now(), kind: "left", user: u });
      }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to who's in, not derivable from props
    if (lines.length) setEvents((e) => [...e, ...lines].slice(-6));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const lines = useMemo(() => {
    const msgs: Line[] = (items ?? []).slice(-12).flatMap((c) => {
      const u = userOf(c.userId);
      return u ? [{ key: c.id, at: c.at, kind: "msg" as const, user: u, c }] : [];
    });
    return [...msgs, ...events].sort((a, b) => a.at - b.at).slice(compact ? -3 : -7);
  }, [items, events, userOf, compact]);
  const byId = useMemo(() => new Map((items ?? []).map((c) => [c.id, c])), [items]);

  if (!lines.length) return null;
  const size = compact ? 24 : 30;
  return (
    <div
      className={`flex w-full flex-col justify-end overflow-hidden pb-1 ${compact ? "max-h-[45%] max-w-[70%] gap-1.5" : "max-h-[38vh] max-w-[min(82%,420px)] gap-2.5 sm:max-w-[45%]"}`}
      style={{ maskImage: "linear-gradient(to bottom, transparent, black 28%)", WebkitMaskImage: "linear-gradient(to bottom, transparent, black 28%)" }}
      aria-live="polite"
    >
      {lines.map((l) => (
        <div key={l.key} className="flex shrink-0 items-start gap-2 animate-[pop-in_220ms_ease-out]">
          {l.kind === "msg" ? (
            // Tap a comment to reply to it.
            <button type="button" onClick={() => onReply(l.c)} className="pointer-events-auto flex min-w-0 items-start gap-2 rounded-2xl text-left transition active:scale-[0.98]">
              <Avatar user={l.user} size={size} className="mt-0.5 rounded-full" />
              <span className="block min-w-0 [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]">
                <span className={`block truncate font-medium text-white/70 ${compact ? "text-[11px]" : "text-[12.5px]"}`}>{l.user.id === me.id ? "You" : l.user.name}</span>
                {l.c.replyTo && (
                  <span className={`mb-0.5 flex min-w-0 items-center gap-1 text-white/55 ${compact ? "text-[10.5px]" : "text-[11.5px]"}`}>
                    <CornerUpLeft className="h-3 w-3 shrink-0" />
                    {byId.get(l.c.replyTo) ? (
                      <span className="truncate">
                        <span className="font-semibold">{byId.get(l.c.replyTo)!.userId === me.id ? "You" : (userOf(byId.get(l.c.replyTo)!.userId)?.name.split(" ")[0] ?? "Someone")}</span>
                        {": "}
                        {byId.get(l.c.replyTo)!.text}
                      </span>
                    ) : (
                      <span className="italic">an earlier comment</span>
                    )}
                  </span>
                )}
                <span className={`block break-words font-semibold leading-snug text-white ${compact ? "text-[12.5px]" : "text-[14.5px]"}`}>{l.c.text}</span>
              </span>
            </button>
          ) : (
            <>
              <span className="grid shrink-0 place-items-center rounded-full bg-white/15" style={{ width: size, height: size }}>
                {l.kind === "joined" ? <Hand className="h-3.5 w-3.5" /> : <DoorOpen className="h-3.5 w-3.5" />}
              </span>
              <p className={`self-center text-white/80 [text-shadow:0_1px_3px_rgba(0,0,0,0.7)] ${compact ? "text-[11.5px]" : "text-[13px]"}`}>
                <span className="font-semibold">{l.user.name.split(" ")[0]}</span> {l.kind === "joined" ? "joined" : "left"}
              </p>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
