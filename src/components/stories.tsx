"use client";

import { BadgeCheck, Camera, Check, Palette, Volume2, VolumeX } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { Avatar } from "./avatar";
import { api, nick, onNicknamesChanged, onServerEvent, useChat } from "./chat-store";
import { CloseIcon, PlusIcon, SendIcon, TrashIcon } from "./icons";
import { ReactionIcon, reactionLabel } from "./reaction-icon";
import { PeoplePicker, Sheet } from "./room-sheets";
import { DECHAT_USER, LIMITS, STORY_BACKGROUNDS, type Story, type StoryAudience, type StoryGroup, type User } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

type StoriesState = {
  groups: StoryGroup[];
  /** I may post as deChat. */
  admin: boolean;
  loaded: boolean;
  composer: boolean;
  /** Whose stories are open in the viewer. */
  viewing: string | null;
  /** A photo/video just picked from the library, for the composer to take. */
  picked: File | null;
};

export const useStories = create<StoriesState>(() => ({ groups: [], admin: false, loaded: false, composer: false, viewing: null, picked: null }));

const withNicknames = (groups: StoryGroup[]) => groups.map((g) => (g.official ? g : { ...g, user: nick(g.user) }));

let inflight: Promise<void> | null = null;
let again = false;
export function refreshStories(): Promise<void> {
  if (inflight) {
    again = true;
    return inflight;
  }
  inflight = api<{ groups: StoryGroup[]; admin: boolean }>("/api/stories")
    .then(({ groups, admin }) => useStories.setState({ groups: withNicknames(groups), admin, loaded: true }))
    .finally(() => {
      inflight = null;
      if (again) {
        again = false;
        void refreshStories().catch(() => {});
      }
    });
  return inflight;
}

/** One hidden file input for the whole app, so "Add status" can open the photo library straight from the tap. */
let library: HTMLInputElement | null = null;
function photoLibrary() {
  if (!library) {
    library = document.createElement("input");
    library.type = "file";
    library.accept = "image/*,video/*";
    library.style.display = "none";
    library.addEventListener("change", () => {
      const file = library!.files?.[0];
      library!.value = "";
      if (file) useStories.setState({ picked: file, composer: true });
    });
    document.body.appendChild(library);
  }
  return library;
}

/**
 * New status: opens the photo library at once (must run inside the tap). The composer
 * opens behind it, so closing the library leaves you writing a text status instead.
 */
export const openComposer = () => {
  photoLibrary().click();
  useStories.setState({ composer: true });
};
export const openStories = (userId: string) => useStories.setState({ viewing: userId });

/** Keep stories live: load once, then refetch when the server says they changed. */
export function useStoriesLive() {
  useEffect(() => {
    refreshStories().catch(() => {});
    const offNick = onNicknamesChanged(() => useStories.setState((s) => ({ groups: withNicknames(s.groups) })));
    const off = onServerEvent((e) => {
      if (e.type === "stories" || e.type === "circle" || e.type === "hello") refreshStories().catch(() => {});
    });
    // Stories expire on their own: drop them from the row without waiting for an event.
    const t = window.setInterval(() => {
      const now = Date.now();
      const { groups } = useStories.getState();
      if (groups.some((g) => g.stories.some((s) => s.expiresAt <= now))) refreshStories().catch(() => {});
    }, 60_000);
    // Opened from an announcement notification (/?story=dechat).
    const url = new URL(window.location.href);
    const who = url.searchParams.get("story");
    if (who) {
      url.searchParams.delete("story");
      window.history.replaceState(null, "", url.pathname + url.search);
      refreshStories()
        .then(() => useStories.getState().groups.some((g) => g.user.id === who) && openStories(who))
        .catch(() => {});
    }
    return () => {
      off();
      offNick();
      window.clearInterval(t);
    };
  }, []);
}

const unseen = (g: StoryGroup) => g.stories.some((s) => !s.seen);

export function ago(at: number, now = Date.now()) {
  const m = Math.floor((now - at) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}

/* ------------------------------------------------------------------ */
/* Bubbles                                                             */
/* ------------------------------------------------------------------ */

/** deChat's own logo, or a person's photo. */
export function StoryAvatar({ user, size, online, ring }: { user: User; size: number; online?: boolean; ring?: string }) {
  if (user.id === DECHAT_USER.id) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- tiny static app icon
      <img src="/icons/icon-192.png" alt="" width={size} height={size} className="shrink-0 rounded-full bg-black object-cover" draggable={false} />
    );
  }
  return <Avatar user={user} size={size} online={online} ring={ring} />;
}

/** The ring around someone with stories: bright while there's something new, dim once seen. */
export function StoryRing({ fresh, size, children }: { fresh: boolean; size: number; children: React.ReactNode }) {
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-full p-[2.5px] ${fresh ? "status-pulse" : ""}`}
      style={{
        width: size,
        height: size,
        background: fresh ? "conic-gradient(from 210deg, #ffd36e, #ff5a7a, #b06ab3, #6a8cff, #2cd4c0, #ffd36e)" : "rgba(255,255,255,0.35)",
      }}
    >
      <span className="grid h-full w-full place-items-center rounded-full bg-[color-mix(in_oklab,var(--b)_70%,var(--c))] p-[2px]">{children}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Everything full-screen: viewer and composer                         */
/* ------------------------------------------------------------------ */

export function StoriesLayer() {
  const composer = useStories((s) => s.composer);
  const viewing = useStories((s) => s.viewing);
  return (
    <>
      <AnimatePresence>{composer && <Composer key="composer" onClose={() => useStories.setState({ composer: false })} />}</AnimatePresence>
      <AnimatePresence>{viewing && <Viewer key="viewer" startUser={viewing} onClose={() => useStories.setState({ viewing: null })} />}</AnimatePresence>
    </>
  );
}

const Eye = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const AUDIENCE_LABEL: Record<StoryAudience, string> = {
  global: "Everyone",
  circle: "My circle",
  only: "Only…",
  except: "Circle except…",
};

function audienceText(s: Story) {
  if (!s.audience) return "";
  if (s.audience === "only") return `Only ${s.people?.length ?? 0} ${s.people?.length === 1 ? "person" : "people"}`;
  if (s.audience === "except") return s.people?.length ? `Circle except ${s.people.length}` : "My circle";
  return AUDIENCE_LABEL[s.audience];
}

function storyLength(s: Story) {
  if (s.kind === "image") return 6000;
  if (s.kind === "text") return Math.min(12_000, Math.max(5000, 3000 + s.text.length * 45));
  return Math.max(1, s.duration ?? 15) * 1000;
}

const REACTIONS = ["❤️", "😂", "😮", "😢", "🔥", "👏"];

function Viewer({ startUser, onClose }: { startUser: string; onClose: () => void }) {
  const { me, circleIds, openChatWith, send } = useChat();
  const router = useRouter();
  // Freeze the order while watching, so a refresh can't move people around under the finger.
  const groupsLive = useStories((s) => s.groups);
  const [order] = useState(() => {
    const all = useStories.getState().groups;
    const start = all.findIndex((g) => g.user.id === startUser);
    // Start at the tapped person; continue through the people after them.
    return (start >= 0 ? all.slice(start) : all).map((g) => g.user.id);
  });
  const groups = useMemo(
    () => order.map((id) => groupsLive.find((g) => g.user.id === id)).filter((g): g is StoryGroup => !!g),
    [order, groupsLive],
  );
  const [gi, setGi] = useState(0);
  const group = groups[gi];
  const [si, setSi] = useState(() => {
    const g = groups[0];
    const i = g ? g.stories.findIndex((s) => !s.seen) : 0;
    return i >= 0 ? i : 0;
  });
  const story = group?.stories[Math.min(si, (group?.stories.length ?? 1) - 1)];
  const mine = !!story && (story.userId === me.id || (!!group?.official && story.audience !== undefined));

  const [held, setHeld] = useState(false);
  const [typing, setTyping] = useState(false);
  const [panel, setPanel] = useState<null | "viewers">(null);
  const [muted, setMuted] = useState(false);
  // Per story: has its photo/video loaded; did I tap Delete once.
  const [readyId, setReadyId] = useState<string | null>(null);
  const ready = !!story && (story.kind === "text" || readyId === story.id);
  const paused = held || typing || !!panel || !ready;
  const bar = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const elapsed = useRef(0);

  // Nothing left to show (deleted or expired): close.
  useEffect(() => {
    if (!group || !story) onClose();
  }, [group, story, onClose]);

  const next = useCallback(() => {
    if (!group) return;
    if (si < group.stories.length - 1) setSi(si + 1);
    else if (gi < groups.length - 1) {
      const g = groups[gi + 1];
      const first = g.stories.findIndex((s) => !s.seen);
      setGi(gi + 1);
      setSi(first >= 0 ? first : 0);
    } else onClose();
  }, [gi, si, group, groups, onClose]);

  const prev = useCallback(() => {
    if (si > 0) setSi(si - 1);
    else if (gi > 0) {
      setGi(gi - 1);
      setSi(groups[gi - 1].stories.length - 1);
    } else {
      elapsed.current = 0;
      if (video.current) video.current.currentTime = 0;
    }
  }, [gi, si, groups]);

  // A new story on screen: restart the clock, and tell the owner I saw it.
  const storyId = story?.id;
  useEffect(() => {
    elapsed.current = 0;
    if (!story) return;
    if (!story.seen) {
      useStories.setState((s) => ({
        groups: s.groups.map((g) => ({ ...g, stories: g.stories.map((x) => (x.id === story.id ? { ...x, seen: true } : x)) })),
      }));
      void api(`/api/stories/${story.id}/view`, { method: "POST" }).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per story
  }, [storyId]);

  // The progress clock (videos follow their own playback).
  useEffect(() => {
    if (!story) return;
    let raf = 0;
    let last = performance.now();
    const total = storyLength(story);
    const tick = (t: number) => {
      const dt = t - last;
      last = t;
      let p: number;
      if (story.kind === "video" && video.current && Number.isFinite(video.current.duration) && video.current.duration > 0) {
        p = video.current.currentTime / video.current.duration;
      } else {
        if (!paused) elapsed.current += dt;
        p = elapsed.current / total;
      }
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, p)})`;
      if (p >= 1 && story.kind !== "video") {
        next();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [story, paused, next]);

  // Pause/resume video with everything else.
  useEffect(() => {
    const v = video.current;
    if (!v || story?.kind !== "video") return;
    if (paused && ready) v.pause();
    else if (!paused)
      v.play().catch(() => {
        // Sound blocked until a tap: play muted.
        v.muted = true;
        setMuted(true);
        v.play().catch(() => {});
      });
  }, [paused, ready, story]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing) return;
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, onClose, typing]);

  // Tap left third = back, elsewhere = next; hold = pause; swipe down = close.
  const press = useRef<{ x: number; y: number; t: number } | null>(null);
  const [drag, setDrag] = useState(0);
  const onDown = (e: React.PointerEvent) => {
    press.current = { x: e.clientX, y: e.clientY, t: Date.now() };
    setHeld(true);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!press.current) return;
    const dy = e.clientY - press.current.y;
    if (dy > 0 && Math.abs(dy) > Math.abs(e.clientX - press.current.x)) setDrag(dy);
  };
  const onUp = (e: React.PointerEvent) => {
    const p = press.current;
    press.current = null;
    setHeld(false);
    setDrag(0);
    if (!p) return;
    const dy = e.clientY - p.y;
    const dx = e.clientX - p.x;
    if (dy > 90) return onClose();
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
      // Swipe sideways: next/previous person.
      if (dx < 0 && gi < groups.length - 1) {
        setGi(gi + 1);
        setSi(0);
      } else if (dx > 0 && gi > 0) {
        setGi(gi - 1);
        setSi(0);
      }
      return;
    }
    if (Date.now() - p.t > 300 || Math.abs(dx) > 12 || Math.abs(dy) > 12) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (e.clientX - rect.left < rect.width / 3) prev();
    else next();
  };

  // Reply / react: goes to our 1:1 chat.
  const [reply, setReply] = useState("");
  const [sent, setSent] = useState("");
  const replyInput = useRef<HTMLInputElement>(null);
  const canReply = !!story && !mine && !group?.official && circleIds.has(story.userId);
  const sendReply = async (text: string) => {
    if (!story || !text.trim()) return;
    const quote =
      story.kind === "text" ? story.text : story.text || (story.kind === "video" ? "🎥 video" : "📷 photo");
    const snippet = quote.length > 60 ? `${quote.slice(0, 59)}…` : quote;
    try {
      const convId = await openChatWith(story.userId);
      send(convId, `↩︎ Status: “${snippet.replace(/\n/g, " ")}”\n${text.trim()}`);
      setReply("");
      setTyping(false);
      replyInput.current?.blur();
      setSent(text.trim().length <= 2 ? `Sent ${text.trim()}` : "Reply sent");
      window.setTimeout(() => setSent(""), 1600);
    } catch {
      setSent("Couldn't send");
      window.setTimeout(() => setSent(""), 1600);
    }
  };

  const [confirmId, setConfirmId] = useState<string | null>(null);
  const confirmDelete = !!story && confirmId === story.id;
  const remove = async () => {
    if (!story) return;
    if (!confirmDelete) return setConfirmId(story.id);
    await api(`/api/stories/${story.id}`, { method: "DELETE" }).catch(() => {});
    await refreshStories().catch(() => {});
  };

  if (!group || !story) return null;
  const who = group.user;

  return (
    <motion.div
      className="keep-dark fixed inset-0 z-[55] flex items-center justify-center bg-black text-white"
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.18 }}
      role="dialog"
      aria-modal="true"
      aria-label={`${who.name}'s status`}
    >
      <div
        className="relative h-full w-full overflow-hidden sm:h-[min(92dvh,860px)] sm:w-auto sm:aspect-[9/16] sm:rounded-[24px]"
        style={{ transform: drag ? `translateY(${drag}px) scale(${1 - Math.min(drag, 300) / 1500})` : undefined, transition: drag ? "none" : "transform 200ms" }}
      >
        {/* The story itself */}
        <div
          className="absolute inset-0 touch-none select-none"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => {
            press.current = null;
            setHeld(false);
            setDrag(0);
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {story.kind === "text" ? (
            <div className="grid h-full w-full place-items-center px-8" style={{ background: STORY_BACKGROUNDS[story.bg] ?? STORY_BACKGROUNDS[0] }}>
              <p
                className="selectable max-w-[34rem] whitespace-pre-wrap break-words text-center font-semibold leading-tight tracking-[-0.02em] drop-shadow-[0_1px_8px_rgba(0,0,0,0.25)]"
                style={{ fontSize: story.text.length < 40 ? 34 : story.text.length < 120 ? 26 : story.text.length < 300 ? 20 : 16 }}
              >
                {story.text}
              </p>
            </div>
          ) : story.kind === "image" ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- authed media */}
              <img
                key={story.id}
                src={`/api/stories/${story.id}/media`}
                alt={story.text || `${who.name}'s photo`}
                className="h-full w-full object-contain"
                draggable={false}
                onLoad={() => setReadyId(story.id)}
                onError={() => setReadyId(story.id)}
              />
            </>
          ) : (
            <video
              key={story.id}
              ref={video}
              src={`/api/stories/${story.id}/media`}
              className="h-full w-full object-contain"
              playsInline
              autoPlay
              muted={muted}
              preload="auto"
              onCanPlay={() => setReadyId(story.id)}
              onError={() => setReadyId(story.id)}
              onEnded={next}
            />
          )}
          {!ready && story.kind !== "text" && (
            <span className="absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 animate-spin rounded-full border-2 border-white/25 border-t-white" />
          )}
          {story.kind !== "text" && story.text && (
            <p className="selectable absolute inset-x-0 bottom-[96px] mx-auto w-fit max-w-[88%] whitespace-pre-wrap break-words rounded-2xl bg-black/55 px-4 py-2 text-center text-[15px] leading-snug backdrop-blur">
              {story.text}
            </p>
          )}
        </div>

        {/* Top: progress, who, close */}
        <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/55 to-transparent px-3 pb-8 pt-[max(env(safe-area-inset-top),10px)]">
          <div className="flex gap-1">
            {group.stories.map((s, i) => (
              <span key={s.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30">
                <span
                  ref={i === si ? bar : undefined}
                  className="block h-full w-full origin-left rounded-full bg-white"
                  style={{ transform: `scaleX(${i < si ? 1 : 0})` }}
                />
              </span>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2.5">
            <button
              className="pointer-events-auto flex min-w-0 items-center gap-2.5 text-left"
              onClick={() => {
                if (group.official || who.id === me.id) return;
                onClose();
                openChatWith(who.id).then((id) => router.push(`/c/${id}`), () => {});
              }}
              disabled={!!group.official || who.id === me.id || !circleIds.has(who.id)}
            >
              <StoryAvatar user={who} size={34} />
              <span className="min-w-0">
                <span className="flex items-center gap-1 truncate text-[14px] font-semibold">
                  {who.id === me.id ? "My status" : who.name}
                  {group.official && (
                    <span className="grid h-4 w-4 place-items-center rounded-full bg-[#4f8cff] text-[9px] font-bold text-white" aria-label="Official">
                      <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
                    </span>
                  )}
                </span>
                <span className="block truncate text-[11.5px] text-white/70">
                  {ago(story.createdAt)}
                  {mine && ` · ${group.official ? "Everyone · announcement" : audienceText(story)}`}
                </span>
              </span>
            </button>
            <span className="flex-1" />
            {story.kind === "video" && (
              <button
                onClick={() => {
                  setMuted(!muted);
                  if (video.current) video.current.muted = !muted;
                }}
                className="pointer-events-auto grid h-9 w-9 place-items-center rounded-full bg-black/30 text-[15px]"
                aria-label={muted ? "Sound on" : "Sound off"}
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
            )}
            <button onClick={onClose} className="pointer-events-auto grid h-9 w-9 place-items-center rounded-full bg-black/30" aria-label="Close">
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Bottom: reply, or my views and delete */}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-3 pb-[max(env(safe-area-inset-bottom),12px)] pt-10">
          {mine ? (
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPanel("viewers")}
                className="flex h-10 items-center gap-2 rounded-full bg-white/15 px-4 text-[13.5px] font-medium backdrop-blur"
              >
                <Eye className="h-4.5 w-4.5 h-[18px] w-[18px]" />
                {story.views ?? 0} {story.views === 1 ? "view" : "views"}
              </button>
              <span className="flex-1" />
              <button
                onClick={remove}
                className={`flex h-10 items-center gap-2 rounded-full px-4 text-[13.5px] font-medium backdrop-blur transition ${
                  confirmDelete ? "bg-red-500 text-white" : "bg-white/15"
                }`}
              >
                <TrashIcon className="h-[18px] w-[18px]" />
                {confirmDelete ? "Tap to delete" : "Delete"}
              </button>
            </div>
          ) : canReply ? (
            <>
              {/* Quick reactions: only while the keyboard is up, just above the reply box. */}
              {typing && (
                <div className="mb-2 flex justify-center gap-2">
                  {REACTIONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      // Keep focus in the reply box, so the keyboard (and this row) stays put until the tap lands.
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => void sendReply(r)}
                      aria-label={`React ${reactionLabel(r)}`}
                      className="grid h-10 w-10 place-items-center rounded-full bg-black/30 backdrop-blur transition active:scale-90"
                    >
                      <ReactionIcon emoji={r} className="h-5 w-5" />
                    </button>
                  ))}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendReply(reply);
                }}
                className="flex items-center gap-2"
              >
                <input
                  ref={replyInput}
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  onFocus={() => setTyping(true)}
                  onBlur={() => !reply && setTyping(false)}
                  placeholder={`Reply to ${who.name.split(" ")[0]}…`}
                  maxLength={LIMITS.messageMax}
                  aria-label="Reply"
                  className="h-11 min-w-0 flex-1 rounded-full bg-black/30 px-4 text-[14.5px] ring-1 ring-white/40 backdrop-blur placeholder:text-white/70 focus:outline-none focus:ring-white"
                />
                {reply.trim() && (
                  <button type="submit" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-black" aria-label="Send reply">
                    <SendIcon className="h-5 w-5" />
                  </button>
                )}
              </form>
            </>
          ) : null}
        </div>

        <AnimatePresence>
          {sent && (
            <motion.p
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="pointer-events-none absolute bottom-[150px] left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-[13px]"
            >
              {sent}
            </motion.p>
          )}
        </AnimatePresence>

        <AnimatePresence>{panel === "viewers" && <ViewersPanel key="v" story={story} onClose={() => setPanel(null)} />}</AnimatePresence>
      </div>
    </motion.div>
  );
}

function ViewersPanel({ story, onClose }: { story: Story; onClose: () => void }) {
  const [viewers, setViewers] = useState<(User & { viewedAt: number })[] | null>(null);
  useEffect(() => {
    api<{ viewers: (User & { viewedAt: number })[] }>(`/api/stories/${story.id}/viewers`)
      .then((r) => setViewers(r.viewers))
      .catch(() => setViewers([]));
  }, [story.id, story.views]);
  return (
    <>
      <motion.div className="absolute inset-0 bg-black/40" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.div
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={{ type: "spring", stiffness: 420, damping: 38 }}
        className="absolute inset-x-0 bottom-0 flex max-h-[60%] flex-col rounded-t-[24px] bg-ui-field ring-1 ring-white/10"
      >
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <h3 className="flex items-center gap-2 text-[16px] font-semibold">
            <Eye className="h-[18px] w-[18px]" /> {viewers ? viewers.length : story.views ?? 0} viewed
          </h3>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full bg-white/[0.08]">
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
        <ul className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-[max(env(safe-area-inset-bottom),12px)]">
          {viewers === null ? (
            <li className="px-2 py-6 text-center text-[13px] text-white/45">Loading…</li>
          ) : viewers.length === 0 ? (
            <li className="px-2 py-6 text-center text-[13px] text-white/45">No one yet. Views show up here.</li>
          ) : (
            viewers.map((u) => (
              <li key={u.id} className="flex items-center gap-3 rounded-2xl px-2 py-2">
                <Avatar user={u} size={38} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14.5px] font-medium">{u.name}</span>
                  <span className="block truncate text-[12px] text-white/45">@{u.username}</span>
                </span>
                <span className="text-[11.5px] text-white/45">{ago(u.viewedAt)}</span>
              </li>
            ))
          )}
        </ul>
      </motion.div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Composer                                                            */
/* ------------------------------------------------------------------ */

type AudiencePick = { audience: StoryAudience | "official"; people: string[] };
const PICK_KEY = "dechat:story-audience";

function loadPick(): AudiencePick {
  try {
    const p = JSON.parse(localStorage.getItem(PICK_KEY) ?? "null");
    if (p && ["global", "circle", "only", "except"].includes(p.audience) && Array.isArray(p.people)) return p;
  } catch {}
  return { audience: "circle", people: [] };
}

type Media = { file: Blob; url: string; kind: "image" | "video"; width?: number; height?: number; duration?: number };

/** Shrink a photo to at most 1920px on its long side (GIFs are kept as they are, to keep moving). */
async function preparePhoto(file: File): Promise<Media> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (file.type === "image/gif") return { file, url, kind: "image", width: w, height: h };
  const scale = Math.min(1, 1920 / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.86));
  if (!blob) return { file, url, kind: "image", width: w, height: h };
  URL.revokeObjectURL(url);
  return { file: blob, url: URL.createObjectURL(blob), kind: "image", width: c.width, height: c.height };
}

function readVideo(file: File): Promise<Media> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    v.onloadedmetadata = () => resolve({ file, url, kind: "video", width: v.videoWidth, height: v.videoHeight, duration: v.duration });
    v.onerror = () => reject(new Error("This video can't be played here. Try an MP4."));
    v.src = url;
  });
}

function upload(media: Media, query: URLSearchParams, onProgress: (p: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/stories?${query}`);
    xhr.setRequestHeader("Content-Type", media.file.type || (media.kind === "video" ? "video/mp4" : "image/jpeg"));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else {
        let msg = `Upload failed (${xhr.status})`;
        try {
          msg = JSON.parse(xhr.responseText).error ?? msg;
        } catch {
          if (xhr.status === 413) msg = "That file is too big";
        }
        reject(new Error(msg));
      }
    };
    xhr.onerror = () => reject(new Error("Connection lost. Try again."));
    xhr.send(media.file);
  });
}

function Composer({ onClose }: { onClose: () => void }) {
  const admin = useStories((s) => s.admin);
  const { circle } = useChat();
  const [text, setText] = useState("");
  const [bg, setBg] = useState(() => Math.floor(Math.random() * STORY_BACKGROUNDS.length));
  const [media, setMedia] = useState<Media | null>(null);
  const [pick, setPick] = useState<AudiencePick>(loadPick);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  // A photo/video chosen from the library the tap opened.
  const chooseRef = useRef<(f: File | undefined) => Promise<void>>(async () => {});
  useEffect(() => {
    const take = (f: File | null) => {
      if (!f) return;
      useStories.setState({ picked: null });
      void chooseRef.current(f);
    };
    take(useStories.getState().picked);
    return useStories.subscribe((st) => take(st.picked));
  }, []);

  useEffect(() => () => void (media && URL.revokeObjectURL(media.url)), [media]);
  // Big type for short statuses. (!important: the app keeps fields at 16px on phones so iOS won't zoom.)
  const size = text.length < 40 ? 32 : text.length < 120 ? 25 : text.length < 300 ? 20 : 16;
  useEffect(() => {
    area.current?.style.setProperty("font-size", `${size}px`, "important");
  }, [size, media]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !choosing && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, choosing]);

  // People who left my circle drop off the saved lists.
  const people = pick.people.filter((id) => circle.circle.some((u) => u.id === id));

  const choose = async (file: File | undefined) => {
    setErr("");
    if (!file) return;
    try {
      if (file.type.startsWith("video/")) {
        if (file.size > LIMITS.storyVideoMax) throw new Error(`Videos can be up to ${LIMITS.storyVideoMax / 1024 / 1024} MB`);
        const m = await readVideo(file);
        if ((m.duration ?? 0) > LIMITS.storyVideoSeconds + 1) {
          URL.revokeObjectURL(m.url);
          throw new Error(`Videos can be up to ${LIMITS.storyVideoSeconds} seconds. Trim it and try again.`);
        }
        setMedia(m);
      } else if (file.type.startsWith("image/")) {
        const m = await preparePhoto(file);
        if (m.file.size > LIMITS.storyImageMax) throw new Error("That photo is too big");
        setMedia(m);
      } else throw new Error("Pick a photo or a video");
      setText("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't open that file");
    }
  };

  useEffect(() => {
    chooseRef.current = choose;
  });

  const post = async () => {
    if (busy) return;
    if (!media && !text.trim()) return area.current?.focus();
    if (pick.audience === "only" && people.length === 0) return setChoosing(true);
    setBusy(true);
    setErr("");
    try {
      const official = pick.audience === "official";
      const audience = official ? "global" : pick.audience;
      if (media) {
        const q = new URLSearchParams({ audience, people: people.join(","), caption: text.trim() });
        if (official) q.set("official", "1");
        if (media.width) q.set("w", String(media.width));
        if (media.height) q.set("h", String(media.height));
        if (media.duration) q.set("d", String(media.duration));
        await upload(media, q, setProgress);
      } else {
        await api("/api/stories", { method: "POST", body: JSON.stringify({ text, bg, audience, people, official }) });
      }
      try {
        if (!official) localStorage.setItem(PICK_KEY, JSON.stringify({ audience: pick.audience, people }));
      } catch {}
      await refreshStories().catch(() => {});
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't post it");
      setBusy(false);
      setProgress(0);
    }
  };

  const label =
    pick.audience === "official"
      ? "deChat · everyone"
      : pick.audience === "only"
        ? `Only ${people.length || "…"}`
        : pick.audience === "except" && people.length
          ? `Circle except ${people.length}`
          : AUDIENCE_LABEL[pick.audience === "except" ? "circle" : pick.audience];

  return (
    <motion.div
      className="keep-dark fixed inset-0 z-[55] flex items-center justify-center bg-black text-white"
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 30 }}
      transition={{ duration: 0.2 }}
      role="dialog"
      aria-modal="true"
      aria-label="New status"
    >
      <div
        className="relative flex h-full w-full flex-col overflow-hidden sm:h-[min(92dvh,860px)] sm:w-auto sm:aspect-[9/16] sm:rounded-[24px]"
        style={{ background: media ? "#000" : STORY_BACKGROUNDS[bg] }}
      >
        {/* Top bar */}
        <div className="relative z-10 flex items-center gap-2 px-3 pt-[max(env(safe-area-inset-top),12px)]">
          <button onClick={onClose} className="grid h-10 w-10 place-items-center rounded-full bg-black/25" aria-label="Close">
            <CloseIcon className="h-5 w-5" />
          </button>
          <span className="flex-1" />
          {media ? (
            <button
              onClick={() => setMedia(null)}
              className="h-10 rounded-full bg-black/35 px-4 text-[13px] font-medium"
            >
              Aa Text instead
            </button>
          ) : (
            <button
              onClick={() => setBg((bg + 1) % STORY_BACKGROUNDS.length)}
              className="h-10 rounded-full bg-black/25 px-4 text-[13px] font-medium"
              aria-label="Change color"
            >
              <Palette className="mr-1.5 inline h-4 w-4 -translate-y-px" />Color
            </button>
          )}
          <button onClick={() => fileInput.current?.click()} className="h-10 rounded-full bg-black/25 px-4 text-[13px] font-medium">
            <Camera className="mr-1.5 inline h-4 w-4 -translate-y-px" />Photo / video
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*,video/*"
            hidden
            onChange={(e) => {
              void choose(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>

        {/* Canvas */}
        <div className="relative min-h-0 flex-1">
          {media ? (
            <>
              {media.kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element -- local preview
                <img src={media.url} alt="" className="absolute inset-0 h-full w-full object-contain" />
              ) : (
                <video src={media.url} className="absolute inset-0 h-full w-full object-contain" autoPlay loop muted playsInline />
              )}
              <input
                value={text}
                onChange={(e) => setText(e.target.value.slice(0, 300))}
                placeholder="Add a caption…"
                aria-label="Caption"
                className="absolute inset-x-4 bottom-4 h-12 rounded-full bg-black/55 px-5 text-[15px] backdrop-blur placeholder:text-white/60 focus:outline-none"
              />
            </>
          ) : (
            <div className="grid h-full place-items-center px-7">
              <textarea
                ref={area}
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value.slice(0, LIMITS.storyTextMax))}
                placeholder="What's on your mind?"
                aria-label="Status"
                rows={4}
                className="no-scrollbar w-full resize-none bg-transparent text-center font-semibold leading-tight tracking-[-0.02em] placeholder:text-white/60 focus:outline-none"
              />
            </div>
          )}
        </div>

        {err && <p className="mx-4 mb-2 rounded-2xl bg-red-500/85 px-4 py-2 text-center text-[13px]">{err}</p>}

        {/* Who sees it + post */}
        <div className="flex items-center gap-2 bg-gradient-to-t from-black/50 to-transparent px-3 pb-[max(env(safe-area-inset-bottom),14px)] pt-4">
          <button
            onClick={() => setChoosing(true)}
            className="flex h-11 min-w-0 items-center gap-2 rounded-full bg-black/40 px-4 text-[13.5px] font-medium backdrop-blur"
          >
            <span className="text-white/65">Share with</span>
            <span className="truncate">{label}</span>
            <span className="text-white/60">▾</span>
          </button>
          <span className="flex-1" />
          <button
            onClick={post}
            disabled={busy || (!media && !text.trim())}
            className="relative flex h-11 items-center gap-2 overflow-hidden rounded-full bg-white px-5 text-[14px] font-semibold text-black transition active:scale-95 disabled:opacity-50"
          >
            {busy && media && <span className="absolute inset-y-0 left-0 bg-black/15" style={{ width: `${progress * 100}%` }} />}
            <span className="relative">{busy ? (media ? `Posting ${Math.round(progress * 100)}%` : "Posting…") : "Post"}</span>
          </button>
        </div>
      </div>

      {choosing && (
        <AudienceSheet
          admin={admin}
          value={{ ...pick, people }}
          onChange={(p) => setPick(p)}
          onClose={() => setChoosing(false)}
        />
      )}
    </motion.div>
  );
}

function AudienceSheet({ admin, value, onChange, onClose }: { admin: boolean; value: AudiencePick; onChange: (p: AudiencePick) => void; onClose: () => void }) {
  const [audience, setAudience] = useState(value.audience);
  const [picked, setPicked] = useState(() => new Set(value.people));
  const none = useMemo(() => new Set<string>(), []);
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const listing = audience === "only" || audience === "except";
  const done = () => {
    if (audience === "only" && picked.size === 0) return;
    onChange({ audience, people: listing ? [...picked] : [] });
    onClose();
  };
  const options: { id: AudiencePick["audience"]; title: string; sub: string }[] = [
    { id: "circle", title: "My circle", sub: "Everyone in your circle" },
    { id: "global", title: "Everyone", sub: "Anyone on deChat can see it" },
    { id: "only", title: "Only share with…", sub: "Just the people you pick" },
    { id: "except", title: "My circle except…", sub: "Hide it from the people you pick" },
    ...(admin ? [{ id: "official" as const, title: "As deChat", sub: "An announcement to everyone, with a notification" }] : []),
  ];
  // While picking people, only the chosen option shows, so the list has room.
  const [showAll, setShowAll] = useState(!listing);
  const shown = showAll || !listing ? options : options.filter((o) => o.id === audience);
  return (
    <Sheet label="Who can see this?" onClose={onClose}>
      <div className="px-3 pb-2">
        {shown.map((o) => (
          <button
            key={o.id}
            onClick={() => {
              if (o.id === audience && listing && !showAll) return setShowAll(true);
              setAudience(o.id);
              setShowAll(o.id !== "only" && o.id !== "except");
            }}
            className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-white/[0.05]"
          >
            <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ring-2 ${audience === o.id ? "ring-white" : "ring-white/30"}`}>
              {audience === o.id && <span className="h-2.5 w-2.5 rounded-full bg-white" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14.5px] font-medium">{o.title}</span>
              <span className="block text-[12px] text-white/50">{o.sub}</span>
            </span>
            {listing && !showAll && <span className="text-[12.5px] font-semibold text-[var(--accent)]">Change</span>}
          </button>
        ))}
      </div>
      {listing && (
        <>
          <p className="px-5 pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">
            {audience === "only" ? "Share with" : "Hide from"} · {picked.size} picked
          </p>
          <PeoplePicker exclude={none} picked={picked} toggle={toggle} />
        </>
      )}
      <div className="shrink-0 px-5 pb-[max(env(safe-area-inset-bottom),16px)] pt-3">
        <button
          onClick={done}
          disabled={audience === "only" && picked.size === 0}
          className="h-12 w-full rounded-full bg-white text-[15px] font-semibold text-black transition active:scale-[0.98] disabled:opacity-40"
        >
          {audience === "only" && picked.size === 0 ? "AudiencePick at least one person" : "Done"}
        </button>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */
/* The row of bubbles at the top of Chats                              */
/* ------------------------------------------------------------------ */

/**
 * The row at the top of Chats: me first, then people with a status who are online,
 * then people with a status, then people online, then everyone else in my circle.
 * Only people with a status get a ring; a new one pulses.
 */
export function StatusRow({
  me,
  circle,
  online,
  openChat,
}: {
  me: User;
  circle: User[];
  online: Set<string>;
  openChat: (userId: string) => void;
}) {
  const groups = useStories((s) => s.groups);
  const mine = groups.find((g) => g.user.id === me.id);
  const items = useMemo(() => {
    const byUser = new Map(groups.filter((g) => g.user.id !== me.id).map((g) => [g.user.id, g]));
    const all: { user: User; group?: StoryGroup }[] = [
      ...[...byUser.values()].map((g) => ({ user: g.user, group: g })),
      ...circle.filter((u) => !byUser.has(u.id)).map((u) => ({ user: u })),
    ];
    const rank = (x: (typeof all)[number]) => (x.group ? (online.has(x.user.id) ? 0 : 1) : online.has(x.user.id) ? 2 : 3);
    const latest = (g?: StoryGroup) => (g ? g.stories[g.stories.length - 1].createdAt : 0);
    return all
      .sort(
        (a, b) =>
          rank(a) - rank(b) ||
          Number(!!b.group && unseen(b.group)) - Number(!!a.group && unseen(a.group)) ||
          latest(b.group) - latest(a.group) ||
          a.user.name.localeCompare(b.user.name),
      )
      .slice(0, 40);
  }, [groups, circle, online, me.id]);

  const bg = "border-[color-mix(in_oklab,var(--b)_70%,var(--c))]";
  return (
    <>
      <div className="flex w-[58px] shrink-0 flex-col items-center gap-2">
        <span className="relative">
          <button onClick={() => (mine ? openStories(me.id) : openComposer())} aria-label={mine ? "View my status" : "Add a status"}>
            {mine ? (
              <StoryRing fresh={false} size={58}>
                <Avatar user={me} size={49} />
              </StoryRing>
            ) : (
              <span className="grid h-[58px] w-[58px] place-items-center">
                <Avatar user={me} size={54} />
              </span>
            )}
          </button>
          <button
            onClick={openComposer}
            aria-label="Add a status"
            className="absolute -bottom-0.5 -right-0.5 grid h-[21px] w-[21px] place-items-center rounded-full bg-white text-black ring-2 ring-[color-mix(in_oklab,var(--b)_70%,var(--c))]"
          >
            <PlusIcon className="h-3 w-3" strokeWidth={3} />
          </button>
        </span>
        <span className="w-full truncate text-center text-[10.5px] font-medium">{mine ? "My status" : "Add status"}</span>
      </div>
      {items.map(({ user, group }) => (
        <button
          key={user.id}
          onClick={() => (group ? openStories(user.id) : openChat(user.id))}
          className="flex w-[58px] shrink-0 flex-col items-center gap-2"
          title={user.name}
        >
          {group ? (
            <StoryRing fresh={unseen(group)} size={58}>
              <StoryAvatar user={user} size={49} online={online.has(user.id)} ring={bg} />
            </StoryRing>
          ) : (
            <span className="grid h-[58px] w-[58px] place-items-center">
              <Avatar user={user} size={54} online={online.has(user.id)} ring={bg} />
            </span>
          )}
          <span className="flex w-full items-center justify-center gap-0.5 truncate text-center text-[10.5px] font-medium">
            <span className="truncate">{user.name.split(" ")[0]}</span>
            {group?.official && <BadgeCheck className="h-3 w-3 shrink-0 text-[#8fb6ff]" />}
          </span>
        </button>
      ))}
    </>
  );
}
