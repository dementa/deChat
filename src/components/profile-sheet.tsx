"use client";

import { ChevronLeft, Expand, Headphones, MessageCircle, Pencil, Phone, Search, Sparkles, Video, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Avatar } from "./avatar";
import { FileCard, Media, mediaKind } from "./attachment";
import { api, learnMyStyle, shareChatHistory, nicknameFor, setNickname, useChatStore, useNow } from "./chat-store";
import { ArrowLeft } from "./icons";
import { keysOf, myIdentity, useChatSealing } from "./secure";
import { openStories, StoryRing, useStories } from "./stories";
import { formatClock } from "@/lib/format";
import { DISAPPEAR_OPTIONS, LIMITS, type Message, type User, type Wallpaper } from "@/lib/types";
import { BUBBLE_COLORS, bubbleStyle, CHAT_THEMES, sameTheme, saveWallpaper, useWallpaperFor, useWallpapers, WallpaperLayer } from "./wallpaper";

type View = "main" | "media" | "mute" | "disappear" | "nickname" | "encryption" | "theme" | "bubble" | "standin";

/**
 * Contact info: a friend's page. Photo, names, quick actions, and the chat's settings
 * (media, notifications, wallpaper, disappearing messages, nickname, encryption, block),
 * grouped like a phone's settings. Sub-pages slide in on the same panel.
 */
export function ProfileSheet({
  user,
  conversationId,
  onClose,
  onWallpaper,
  onSearch,
  onCall,
}: {
  user: User;
  conversationId: string;
  onClose: () => void;
  onWallpaper?: () => void;
  onSearch?: () => void;
  onCall?: (video: boolean) => void;
}) {
  const [view, setView] = useState<View>("main");

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (view === "main" ? onClose() : setView("main"));
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [view, onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/50 backdrop-blur-[2px]" onClick={onClose}>
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Contact info"
        onClick={(e) => e.stopPropagation()}
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        transition={{ type: "spring", stiffness: 420, damping: 40 }}
        className="relative flex h-full w-full flex-col overflow-hidden bg-ui-base text-white"
      >
        <AnimatePresence initial={false} mode="popLayout">
          <motion.div
            key={view}
            initial={{ x: view === "main" ? -40 : 60, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: view === "main" ? -40 : 60, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col"
          >
            {view === "main" ? (
              <Main
                user={user}
                conversationId={conversationId}
                onClose={onClose}
                open={setView}
                onSearch={onSearch}
                onCall={onCall}
              />
            ) : view === "media" ? (
              <MediaPage conversationId={conversationId} back={() => setView("main")} />
            ) : view === "mute" ? (
              <MutePage conversationId={conversationId} back={() => setView("main")} />
            ) : view === "disappear" ? (
              <DisappearPage conversationId={conversationId} back={() => setView("main")} />
            ) : view === "nickname" ? (
              <NicknamePage user={user} back={() => setView("main")} />
            ) : view === "theme" ? (
              <ThemePage conversationId={conversationId} back={() => setView("main")} openBubble={() => setView("bubble")} onWallpaper={onWallpaper} />
            ) : view === "standin" ? (
              <StandinPage user={user} conversationId={conversationId} back={() => setView("main")} />
            ) : view === "bubble" ? (
              <BubblePage conversationId={conversationId} back={() => setView("theme")} />
            ) : (
              <EncryptionPage user={user} back={() => setView("main")} />
            )}
          </motion.div>
        </AnimatePresence>
      </motion.div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Building blocks                                                     */
/* ------------------------------------------------------------------ */

function TopBar({ title, onBack, right }: { title: string; onBack: () => void; right?: React.ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-3 px-4 pb-2 pt-[max(env(safe-area-inset-top),14px)]">
      <button
        onClick={onBack}
        aria-label="Back"
        className="grid h-11 w-11 place-items-center rounded-full bg-ui-raised ring-1 ring-white/10 transition active:scale-95"
      >
        <ArrowLeft className="h-5 w-5" />
      </button>
      <h2 className="min-w-0 flex-1 truncate text-center text-[17px] font-semibold">{title}</h2>
      <div className="flex w-11 justify-end">{right}</div>
    </div>
  );
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`overflow-hidden rounded-[22px] bg-ui-raised ${className}`}>{children}</div>;
}

function Row({
  icon,
  label,
  sub,
  value,
  onClick,
  danger,
  chevron = true,
  trailing,
}: {
  icon: React.ReactNode;
  label: string;
  sub?: string;
  value?: string;
  /** Something small on the right (a color swatch, a thumbnail). */
  trailing?: React.ReactNode;
  onClick?: () => void;
  danger?: boolean;
  chevron?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={!onClick}
      className={`group flex w-full items-center gap-4 pl-4 text-left transition enabled:active:bg-white/[0.04] ${danger ? "text-red-400" : ""}`}
    >
      <span className={`grid h-6 w-6 shrink-0 place-items-center ${danger ? "" : "text-white/90"}`}>{icon}</span>
      <span className="flex min-h-[56px] min-w-0 flex-1 items-center gap-3 border-b border-white/[0.07] py-3 pr-4 group-last:border-b-0">
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] leading-snug">{label}</span>
          {sub && <span className="mt-0.5 block text-[12.5px] leading-snug text-white/50">{sub}</span>}
        </span>
        {value && <span className="shrink-0 text-[15px] text-white/50">{value}</span>}
        {trailing}
        {chevron && onClick && <Chevron className="h-4 w-4 shrink-0 text-white/35" />}
      </span>
    </button>
  );
}

function Tile({ icon, label, onClick, disabled }: { icon: React.ReactNode; label: string; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled || !onClick}
      className="flex h-[80px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[20px] bg-ui-raised text-[12.5px] transition active:scale-[0.97] disabled:opacity-40"
    >
      {icon}
      {label}
    </button>
  );
}

function Choice({ label, sub, selected, onClick }: { label: string; sub?: string; selected: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className="group flex w-full items-center gap-4 pl-4 text-left transition active:bg-white/[0.04]" role="radio" aria-checked={selected}>
      <span className="flex min-h-[54px] flex-1 items-center gap-3 border-b border-white/[0.07] py-3 pr-4 group-last:border-b-0">
        <span className="min-w-0 flex-1">
          <span className="block text-[16px]">{label}</span>
          {sub && <span className="block text-[12.5px] text-white/50">{sub}</span>}
        </span>
        <span
          className={`grid h-[22px] w-[22px] place-items-center rounded-full ring-2 ${selected ? "bg-[var(--accent)] ring-[var(--accent)]" : "ring-white/25"}`}
        >
          {selected && <span className="h-2 w-2 rounded-full bg-black" />}
        </span>
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Main page                                                           */
/* ------------------------------------------------------------------ */

function muteLabel(until: number | undefined) {
  if (!until) return "On";
  if (until === -1) return "Muted";
  const h = Math.round((until - Date.now()) / 3600_000);
  return h <= 24 ? `Muted · ${Math.max(1, h)}h` : `Muted · ${Math.round(h / 24)}d`;
}

function Main({
  user,
  conversationId,
  onClose,
  open,
  onSearch,
  onCall,
}: {
  user: User;
  conversationId: string;
  onClose: () => void;
  open: (v: View) => void;
  onSearch?: () => void;
  onCall?: (video: boolean) => void;
}) {
  const online = useChatStore((s) => s.online.has(user.id) && !s.blockedIds.has(user.id));
  const blocked = useChatStore((s) => s.blockedIds.has(user.id));
  const inCircle = useChatStore((s) => s.circleIds.has(user.id));
  const meId = useChatStore((s) => s.me.id);
  const convo = useChatStore((s) => s.conversations.find((c) => c.id === conversationId));
  const thread = useChatStore((s) => s.messages[conversationId]);
  const status = useStories((s) => s.groups.find((g) => g.user.id === user.id));
  const sealing = useChatSealing([meId, user.id].sort());
  const realName = user.realName ?? user.name;
  const nickname = nicknameFor(user.id);
  const mediaCount = useMemo(() => collect(thread).total, [thread]);
  const [common, setCommon] = useState<{ id: string; name: string; size: number }[] | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ groups: { id: string; name: string; size: number }[] }>(`/api/users/${user.id}/common`)
      .then((d) => alive && setCommon(d.groups))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [user.id]);

  const router = useRouter();
  const [viewing, setViewing] = useState(false);
  const photo = user.avatar ? `/api/avatars/${user.id}?v=${user.avatar}` : null;

  const disappear = DISAPPEAR_OPTIONS.find((o) => o.secs === (convo?.disappearSecs ?? 0))?.label ?? "Off";
  const showStatus = () => {
    onClose();
    openStories(user.id);
  };

  return (
    <>
      <div className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto px-4 pb-[max(env(safe-area-inset-bottom),24px)]">
        {/* Header: their photo, big, over a soft blur of itself */}
        <div className="relative -mx-4 overflow-hidden pb-6">
          {photo && (
            // eslint-disable-next-line @next/next/no-img-element -- their profile photo, blurred as a backdrop
            <img src={photo} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-125 object-cover opacity-45 blur-3xl" />
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-transparent to-[var(--color-ui-base)]" />
          <div className="relative flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),14px)]">
            <button onClick={onClose} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full bg-black/25 ring-1 ring-white/15 backdrop-blur-md transition active:scale-95">
              <ChevronLeft className="h-6 w-6" />
            </button>
            <button onClick={() => open("nickname")} className="flex h-11 items-center gap-1.5 rounded-full bg-black/25 px-4 text-[14px] ring-1 ring-white/15 backdrop-blur-md">
              <Pencil className="h-4 w-4" /> Edit
            </button>
          </div>
          <div className="relative flex flex-col items-center px-4 pt-2 text-center">
            <div className="relative">
              {status ? (
                <button onClick={showStatus} aria-label={`View ${user.name}'s status`}>
                  <StoryRing fresh={status.stories.some((s) => !s.seen)} size={176}>
                    <Avatar user={user} size={162} />
                  </StoryRing>
                </button>
              ) : (
                <button onClick={() => photo && setViewing(true)} disabled={!photo} aria-label="View profile photo" className="rounded-full">
                  <Avatar user={user} size={168} className="rounded-full shadow-[0_20px_50px_rgba(0,0,0,0.45)]" />
                </button>
              )}
              {status && photo && (
                <button onClick={() => setViewing(true)} aria-label="View profile photo" className="absolute bottom-1 right-1 grid h-10 w-10 place-items-center rounded-full bg-black/60 ring-2 ring-[var(--color-ui-base)] backdrop-blur">
                  <Expand className="h-4 w-4" />
                </button>
              )}
            </div>
            <p className="mt-4 text-[30px] font-bold leading-tight tracking-[-0.02em]">{user.name}</p>
            <p className="mt-1 text-[15px] text-white/55">
              {nickname ? `~${realName}` : `@${user.username}`}
              {online ? <span className="text-[#3ddc68]"> · Online</span> : inCircle ? <span> · In your circle</span> : null}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-5 gap-2">
          <Tile icon={<MessageCircle className="h-6 w-6" />} label="Message" onClick={onClose} />
          <Tile icon={<Phone className="h-6 w-6" />} label="Voice" onClick={onCall && !blocked && inCircle ? () => onCall(false) : undefined} />
          <Tile icon={<Video className="h-6 w-6" />} label="Video" onClick={onCall && !blocked && inCircle ? () => onCall(true) : undefined} />
          <Tile icon={<Headphones className="h-6 w-6" />} label="Duet" onClick={!blocked && inCircle ? () => router.push(`/c/${conversationId}/duet`) : undefined} />
          <Tile icon={<Search className="h-6 w-6" />} label="Search" onClick={onSearch} />
        </div>

        {status && (
          <Card className="mt-4">
            <Row icon={<StatusIcon />} label="Status" sub={`${status.stories.length} update${status.stories.length === 1 ? "" : "s"} · tap to view`} onClick={showStatus} />
          </Card>
        )}

        <Card className="mt-4">
          <Row icon={<ImageIcon />} label="Media, links and docs" value={String(mediaCount)} onClick={() => open("media")} />
        </Card>

        <Card className="mt-4">
          <Row icon={<BellIcon />} label="Notifications" value={muteLabel(convo?.mutedUntil)} onClick={() => open("mute")} />
          <Row icon={<PaletteIcon />} label="Chat theme" sub="Wallpaper and bubble color, only you see them" onClick={() => open("theme")} />
          <Row icon={<TagIcon />} label="Nickname" value={nickname || "Add"} onClick={() => open("nickname")} />
        </Card>

        {convo?.standin && (
          <Card className="mt-4">
            <Row
              icon={<SparkleIcon />}
              label="AI stand-in"
              sub="Answers for you when you don't reply"
              value={convo.standin.on ? `On · ${Math.round(convo.standin.delaySecs / 60)} min` : "Off"}
              onClick={() => open("standin")}
            />
          </Card>
        )}

        <Card className="mt-4">
          <Row icon={<TimerIcon />} label="Disappearing messages" value={disappear} onClick={() => open("disappear")} />
          <Row
            icon={<LockIcon />}
            label="Encryption"
            sub={
              convo?.plain
                ? convo.standin?.on
                  ? "Off in this chat while your AI stand-in is on."
                  : "Messages in this chat aren't end-to-end encrypted."
                : sealing?.on
                ? "Messages are end-to-end encrypted. Tap to verify."
                : sealing
                  ? `Not yet: ${user.name.split(" ")[0]} needs to update deChat.`
                  : "Messages are end-to-end encrypted once you both set up a PIN."
            }
            onClick={sealing?.on && !convo?.plain ? () => open("encryption") : undefined}
          />
        </Card>

        {common && (
          <>
            <p className="mb-2 mt-6 px-1 text-[15px] font-semibold">
              {common.length ? `${common.length} group${common.length === 1 ? "" : "s"} in common` : "No groups in common"}
            </p>
            {common.length > 0 && (
              <Card>
                {common.map((g) => (
                  <Link key={g.id} href={`/c/${g.id}`} onClick={onClose} className="group flex w-full items-center gap-4 pl-4">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 text-[15px] font-semibold">
                      {g.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="flex min-h-[58px] flex-1 items-center border-b border-white/[0.07] pr-4 group-last:border-b-0">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[16px]">{g.name}</span>
                        <span className="block text-[12.5px] text-white/50">{g.size} people</span>
                      </span>
                      <Chevron className="h-4 w-4 text-white/35" />
                    </span>
                  </Link>
                ))}
              </Card>
            )}
          </>
        )}

        <Card className="mt-6">
          <BlockRow user={user} blocked={blocked} />
        </Card>
        {!inCircle && !blocked && <p className="mt-3 text-center text-[12.5px] text-white/45">Not in your circle.</p>}
      </div>
      {viewing && photo && <PhotoViewer src={photo} name={user.name} onClose={() => setViewing(false)} />}
    </>
  );
}

/** Their profile photo, full screen. Tap anywhere (or Esc) to close. */
function PhotoViewer({ src, name, onClose }: { src: string; name: string; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);
  return createPortal(
    <div className="keep-dark fixed inset-0 z-[80] flex flex-col bg-black animate-[fade-in_150ms_ease-out]" onClick={onClose}>
      <div className="flex items-center gap-3 px-4 pb-3 pt-[max(env(safe-area-inset-top),14px)] text-white">
        <button onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full bg-white/10 hover:bg-white/20">
          <X className="h-5 w-5" />
        </button>
        <p className="min-w-0 flex-1 truncate text-[15px] font-semibold">{name}</p>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-4 pb-[max(env(safe-area-inset-bottom),24px)]">
        {/* eslint-disable-next-line @next/next/no-img-element -- private, auth-gated photo */}
        <img src={src} alt={`${name}'s profile photo`} className="max-h-full max-w-full rounded-2xl object-contain animate-[pop-in_200ms_ease-out]" onClick={(e) => e.stopPropagation()} />
      </div>
    </div>,
    document.body,
  );
}

function BlockRow({ user, blocked }: { user: User; blocked: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const first = user.name.split(" ")[0];
  const run = async () => {
    if (!blocked && !confirm) return setConfirm(true);
    setBusy(true);
    try {
      const s = useChatStore.getState();
      await (blocked ? s.unblockUser(user.id) : s.blockUser(user.id));
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Row
        icon={<BlockIcon />}
        label={busy ? "…" : blocked ? `Unblock ${first}` : confirm ? `Tap again to block ${first}` : `Block ${first}`}
        sub={
          blocked
            ? "They can't message or call you, or see your status and when you're online."
            : confirm
              ? "They won't be told. They can't message or call you, or see your status."
              : undefined
        }
        danger={!blocked}
        chevron={false}
        onClick={() => void run()}
      />
      {confirm && !blocked && <Row icon={<span />} label="Cancel" chevron={false} onClick={() => setConfirm(false)} />}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Media, links and docs                                               */
/* ------------------------------------------------------------------ */

const LINK_RE = /\bhttps?:\/\/[^\s<>"]+/gi;

function collect(thread: Message[] | undefined) {
  const media: Message[] = [];
  const docs: Message[] = [];
  const links: { url: string; m: Message }[] = [];
  for (const m of thread ?? []) {
    if (m.locked || m.status) continue;
    if (m.file && !m.viewOnce) {
      const k = mediaKind(m.file.type);
      if (k === "image" || k === "video") media.push(m);
      else if (!m.file.waveform) docs.push(m);
    }
    for (const url of m.text.match(LINK_RE) ?? []) links.push({ url: url.replace(/[.,!?)]+$/, ""), m });
  }
  return { media: media.reverse(), docs: docs.reverse(), links: links.reverse(), total: media.length + docs.length + links.length };
}

function MediaPage({ conversationId, back }: { conversationId: string; back: () => void }) {
  const thread = useChatStore((s) => s.messages[conversationId]);
  const { media, docs, links } = useMemo(() => collect(thread), [thread]);
  const [tab, setTab] = useState<"media" | "links" | "docs">("media");
  const tabs = [
    { id: "media" as const, label: "Media", n: media.length },
    { id: "links" as const, label: "Links", n: links.length },
    { id: "docs" as const, label: "Docs", n: docs.length },
  ];
  return (
    <>
      <TopBar title="Media, links and docs" onBack={back} />
      <div className="mx-4 mb-3 grid shrink-0 grid-cols-3 gap-1 rounded-full bg-ui-raised p-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`h-9 rounded-full text-[14px] font-medium transition ${tab === t.id ? "bg-white text-black" : "text-white/70"}`}
          >
            {t.label}
            {t.n ? ` · ${t.n}` : ""}
          </button>
        ))}
      </div>
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-[max(env(safe-area-inset-bottom),24px)]">
        {tab === "media" &&
          (media.length ? (
            <div className="grid grid-cols-3 gap-1">
              {media.map((m) => (
                <div key={m.id} className="aspect-square overflow-hidden rounded-[10px] [&>button]:!h-full [&>button]:!rounded-none [&>button]:![aspect-ratio:auto]">
                  <Media file={m.file!} sending={false} />
                </div>
              ))}
            </div>
          ) : (
            <Empty text="Photos and videos you share in this chat show up here." />
          ))}
        {tab === "links" &&
          (links.length ? (
            <Card>
              {links.map(({ url, m }, i) => (
                <a key={`${m.id}-${i}`} href={url} target="_blank" rel="noopener noreferrer" className="group flex items-center gap-4 pl-4">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/10 text-[15px] font-semibold">
                    {host(url).slice(0, 1).toUpperCase()}
                  </span>
                  <span className="flex min-h-[60px] min-w-0 flex-1 items-center border-b border-white/[0.07] py-2 pr-4 group-last:border-b-0">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px]">{host(url)}</span>
                      <span className="block truncate text-[12px] text-[var(--accent)]">{url}</span>
                    </span>
                    <span className="text-[11px] text-white/40">{formatClock(m.createdAt)}</span>
                  </span>
                </a>
              ))}
            </Card>
          ) : (
            <Empty text="Links you share in this chat show up here." />
          ))}
        {tab === "docs" &&
          (docs.length ? (
            <div className="flex flex-col gap-2">
              {docs.map((m) => (
                <div key={m.id} className="rounded-2xl bg-ui-raised p-2">
                  <FileCard file={m.file!} sending={false} />
                </div>
              ))}
            </div>
          ) : (
            <Empty text="Documents and audio files you share in this chat show up here." />
          ))}
        <p className="mt-4 text-center text-[11.5px] text-white/40">From the messages loaded in this chat.</p>
      </div>
    </>
  );
}

function host(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function Empty({ text }: { text: string }) {
  return <p className="px-8 py-16 text-center text-[14px] leading-relaxed text-white/45">{text}</p>;
}

/* ------------------------------------------------------------------ */
/* Notifications (mute)                                                */
/* ------------------------------------------------------------------ */

function MutePage({ conversationId, back }: { conversationId: string; back: () => void }) {
  const until = useChatStore((s) => s.conversations.find((c) => c.id === conversationId)?.mutedUntil ?? 0);
  const [busy, setBusy] = useState(false);
  const set = async (value: number) => {
    setBusy(true);
    try {
      await useChatStore.getState().muteChat(conversationId, value);
    } finally {
      setBusy(false);
    }
  };
  const now = useNow();
  // Times are worked out when tapped.
  const options = [
    { label: "On", value: () => 0, sub: "Get a notification for every message" },
    { label: "8 hours", value: () => Date.now() + 8 * 3600_000 },
    { label: "1 week", value: () => Date.now() + 7 * 86_400_000 },
    { label: "Always", value: () => -1 },
  ];
  const current = !until ? 0 : until === -1 ? -1 : until - now <= 8 * 3600_000 + 60_000 ? 1 : 2;
  return (
    <>
      <TopBar title="Notifications" onBack={back} />
      <div className="px-4">
        <p className="mb-3 px-1 text-[13px] leading-relaxed text-white/55">
          Muted chats stay quiet: no notifications for new messages. You&apos;ll still see them in the app.
        </p>
        <Card className={busy ? "opacity-60" : ""}>
          {options.map((o, i) => (
            <Choice key={o.label} label={o.label} sub={o.sub} selected={i === (current === -1 ? 3 : current)} onClick={() => void set(o.value())} />
          ))}
        </Card>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Disappearing messages                                               */
/* ------------------------------------------------------------------ */

function DisappearPage({ conversationId, back }: { conversationId: string; back: () => void }) {
  const secs = useChatStore((s) => s.conversations.find((c) => c.id === conversationId)?.disappearSecs ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <TopBar title="Disappearing messages" onBack={back} />
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4">
        <div className="flex flex-col items-center py-4 text-center">
          <span className="grid h-20 w-20 place-items-center rounded-full bg-ui-raised text-[var(--accent)]">
            <TimerIcon className="h-10 w-10" />
          </span>
          <p className="mt-4 max-w-[320px] text-[13.5px] leading-relaxed text-white/60">
            New messages in this chat disappear after the time you choose, for everyone. Messages sent before you turn it on stay.
          </p>
        </div>
        <Card className={busy ? "opacity-60" : ""}>
          {DISAPPEAR_OPTIONS.map((o) => (
            <Choice
              key={o.secs}
              label={o.label}
              selected={secs === o.secs}
              onClick={async () => {
                if (o.secs === secs) return;
                setBusy(true);
                setError("");
                try {
                  await useChatStore.getState().setDisappearing(conversationId, o.secs);
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Couldn't change it");
                } finally {
                  setBusy(false);
                }
              }}
            />
          ))}
        </Card>
        {error && <p className="mt-3 text-center text-[13px] text-red-300">{error}</p>}
        <p className="mt-3 px-1 text-[12px] leading-relaxed text-white/40">
          People can still screenshot or save things before they disappear. Everyone in the chat sees when this changes.
        </p>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Nickname                                                            */
/* ------------------------------------------------------------------ */

function NicknamePage({ user, back }: { user: User; back: () => void }) {
  const realName = user.realName ?? user.name;
  const [value, setValue] = useState(() => nicknameFor(user.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saved = nicknameFor(user.id);
  const save = async (next: string) => {
    setBusy(true);
    setError("");
    try {
      await setNickname(user.id, next);
      back();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save it");
      setBusy(false);
    }
  };
  return (
    <>
      <TopBar
        title="Nickname"
        onBack={back}
        right={
          <button
            onClick={() => void save(value)}
            disabled={busy || value.trim() === saved}
            className="h-11 rounded-full bg-white px-4 text-[15px] font-semibold text-black disabled:opacity-40"
          >
            Save
          </button>
        }
      />
      <div className="px-4 pt-2">
        <div className="flex flex-col items-center pb-5">
          <Avatar user={user} size={88} />
        </div>
        <Card>
          <input
            value={value}
            onChange={(e) => setValue(e.target.value.slice(0, LIMITS.nameMax))}
            placeholder={realName}
            autoFocus
            className="h-14 w-full bg-transparent px-4 text-[17px] placeholder:text-white/30 focus:outline-none"
            onKeyDown={(e) => e.key === "Enter" && void save(value)}
          />
        </Card>
        <p className="mt-2 px-1 text-[12.5px] leading-relaxed text-white/45">
          Shows in your chats, calls and statuses instead of “{realName}”. Only you see it.
        </p>
        {saved && (
          <Card className="mt-4">
            <Row icon={<span />} label={`Use “${realName}” again`} chevron={false} onClick={() => void save("")} />
          </Card>
        )}
        {error && <p className="mt-3 text-center text-[13px] text-red-300">{error}</p>}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Encryption: verify the security code                                */
/* ------------------------------------------------------------------ */

/** 60 digits from both public keys (same on both phones): compare them to rule out a swapped key. */
async function securityCode(a: string, b: string) {
  const [x, y] = [a, b].sort();
  const enc = new TextEncoder();
  const h1 = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`dechat-safety|0|${x}|${y}`)));
  const h2 = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`dechat-safety|1|${x}|${y}`)));
  const bytes = new Uint8Array([...h1, ...h2]);
  const groups: string[] = [];
  for (let i = 0; i < 12; i++) {
    const n = ((bytes[i * 4] << 24) | (bytes[i * 4 + 1] << 16) | (bytes[i * 4 + 2] << 8) | bytes[i * 4 + 3]) >>> 0;
    groups.push(String(n % 100000).padStart(5, "0"));
  }
  return groups;
}

function EncryptionPage({ user, back }: { user: User; back: () => void }) {
  const [code, setCode] = useState<string[] | null>(null);
  useEffect(() => {
    let alive = true;
    const me = myIdentity();
    if (!me) return;
    keysOf([user.id])
      .then((k) => (k[user.id]?.[0] ? securityCode(me.publicKey, k[user.id][0]) : null))
      .then((c) => alive && setCode(c))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [user.id]);
  const first = user.name.split(" ")[0];
  return (
    <>
      <TopBar title="Encryption" onBack={back} />
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
        <div className="flex flex-col items-center py-4 text-center">
          <span className="grid h-20 w-20 place-items-center rounded-full bg-ui-raised text-[var(--accent)]">
            <LockIcon className="h-9 w-9" />
          </span>
          <p className="mt-4 text-[20px] font-semibold">Verify security code</p>
          <p className="mt-2 max-w-[330px] text-[13.5px] leading-relaxed text-white/60">
            Messages and calls with {first} are end-to-end encrypted. Open this page on both phones: if the numbers match, nobody is
            in between.
          </p>
        </div>
        <Card className="px-5 py-5">
          {code ? (
            <div className="grid grid-cols-4 gap-x-3 gap-y-3 text-center font-mono text-[19px] tracking-[0.06em]">
              {code.map((g, i) => (
                <span key={i}>{g}</span>
              ))}
            </div>
          ) : (
            <p className="text-center text-[13.5px] text-white/50">Working out the code…</p>
          )}
        </Card>
        <p className="mt-3 px-1 text-[12px] leading-relaxed text-white/40">
          The code changes if either of you resets your PIN. Then compare again.
        </p>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* AI stand-in                                                         */
/* ------------------------------------------------------------------ */

const STANDIN_DELAYS = [
  { secs: 60, label: "1 minute" },
  { secs: 120, label: "2 minutes" },
  { secs: 300, label: "5 minutes" },
  { secs: 600, label: "10 minutes" },
  { secs: 1800, label: "30 minutes" },
];

type StandinState = {
  on: boolean;
  delaySecs: number;
  persona: string;
  aiReady: boolean;
  style: { learnedAt: number; sampleCount: number; guide: string } | null;
};

function ago(ts: number, now: number) {
  const m = Math.round((now - ts) / 60_000);
  if (m < 2) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)} days ago`;
}

function StandinPage({ user, conversationId, back }: { user: User; conversationId: string; back: () => void }) {
  const [state, setState] = useState<StandinState | null>(null);
  const [persona, setPersonaText] = useState("");
  const [busy, setBusy] = useState(false);
  const [learning, setLearning] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const now = useNow();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const first = user.name.split(" ")[0];

  useEffect(() => {
    let alive = true;
    api<StandinState>(`/api/conversations/${conversationId}/standin`)
      .then((s) => {
        if (!alive) return;
        setState(s);
        setPersonaText(s.persona);
      })
      .catch((e) => alive && setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't load" }));
    return () => {
      alive = false;
    };
  }, [conversationId]);

  const save = async (body: Partial<StandinState>, done?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const s = await api<StandinState>(`/api/conversations/${conversationId}/standin`, { method: "PUT", body: JSON.stringify(body) });
      setState(s);
      if (done) setMsg({ ok: true, text: done });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't save" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar title="AI stand-in" onBack={back} />
      <div className={`no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-10 ${busy ? "opacity-80" : ""}`}>
        <div className="flex flex-col items-center py-4 text-center">
          <span className="grid h-20 w-20 place-items-center rounded-full bg-ui-raised text-[var(--accent)]">
            <SparkleIcon className="h-10 w-10" />
          </span>
          <p className="mt-4 max-w-[330px] text-[13.5px] leading-relaxed text-white/60">
            When {first} messages you and you don&apos;t reply in time, your AI answers as you and keeps the chat going. The moment you
            write yourself, it steps back.
          </p>
        </div>

        {state && !state.aiReady && <p className="mb-3 text-center text-[13px] text-red-300">AI isn&apos;t set up on this server yet.</p>}

        <Card>
          <button
            role="switch"
            aria-checked={!!state?.on}
            disabled={!state || busy}
            onClick={async () => {
              if (!state) return;
              const turningOn = !state.on;
              await save({ on: turningOn }, turningOn ? "Stand-in is on. Sharing this chat's history with it…" : "Stand-in is off.");
              // Let it look back through this chat (my phone decrypts it; deleted when turned off).
              if (turningOn)
                shareChatHistory(conversationId)
                  .then(() => setMsg({ ok: true, text: "Stand-in is on, and can look back through this chat." }))
                  .catch(() => setMsg({ ok: false, text: "On, but couldn't share the chat's history. Try turning it off and on." }));
            }}
            className="flex min-h-[58px] w-full items-center gap-3 px-4 text-left"
          >
            <span className="flex-1 text-[16px]">Answer for me with AI</span>
            <span className={`relative h-[31px] w-[51px] rounded-full transition ${state?.on ? "bg-[#34c759]" : "bg-white/20"}`}>
              <span className={`absolute top-[2px] h-[27px] w-[27px] rounded-full bg-white shadow transition-all ${state?.on ? "left-[22px]" : "left-[2px]"}`} />
            </span>
          </button>
        </Card>

        <p className="mb-2 mt-6 px-1 text-[15px] font-semibold text-white/55">Takes over after</p>
        <Card>
          {STANDIN_DELAYS.map((d) => (
            <Choice key={d.secs} label={d.label} selected={state?.delaySecs === d.secs} onClick={() => void save({ delaySecs: d.secs })} />
          ))}
        </Card>

        <p className="mb-2 mt-6 px-1 text-[15px] font-semibold text-white/55">About you, for your AI</p>
        <Card className="p-3">
          <textarea
            value={persona}
            onChange={(e) => setPersonaText(e.target.value.slice(0, 2000))}
            rows={5}
            placeholder={"How you text, things it should know, what to avoid.\ne.g. I'm at work 9–5. I text short, mix English and Luganda. Never discuss money."}
            className="w-full resize-none bg-transparent text-[15px] leading-relaxed placeholder:text-white/30 focus:outline-none"
          />
          <div className="flex justify-end">
            <button
              onClick={() => void save({ persona }, "Saved. Your AI uses this in every chat.")}
              disabled={busy || persona === (state?.persona ?? "")}
              className="h-9 rounded-full bg-white px-4 text-[13px] font-semibold text-black disabled:opacity-40"
            >
              Save
            </button>
          </div>
        </Card>
        <p className="mb-2 mt-6 px-1 text-[15px] font-semibold text-white/55">Your texting style</p>
        <Card className="p-4">
          {state?.style ? (
            <>
              <p className="text-[13.5px] text-white/80">
                Learned from {state.style.sampleCount} of your messages · {ago(state.style.learnedAt, now)}
              </p>
              <button onClick={() => setShowGuide((v) => !v)} className="mt-1 text-[12.5px] font-medium text-[var(--accent)]">
                {showGuide ? "Hide what it learned" : "See what it learned"}
              </button>
              {showGuide && <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-relaxed text-white/60">{state.style.guide}</p>}
            </>
          ) : (
            <p className="text-[13.5px] leading-relaxed text-white/60">
              Let your AI study how you text: your length, languages, slang, emoji. It reads only your own messages, here on this device.
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <button
              onClick={async () => {
                setLearning(true);
                setMsg(null);
                try {
                  const style = await learnMyStyle();
                  setState((s) => (s ? { ...s, style } : s));
                  setMsg({ ok: true, text: "Got it. Replies will sound more like you." });
                } catch (e) {
                  setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't learn your style" });
                } finally {
                  setLearning(false);
                }
              }}
              disabled={learning || !state?.aiReady}
              className="h-10 flex-1 rounded-full bg-white text-[14px] font-semibold text-black disabled:opacity-40"
            >
              {learning ? "Reading your messages…" : state?.style ? "Learn again" : "Learn my style"}
            </button>
            {state?.style && (
              <button
                onClick={async () => {
                  await api("/api/me/style", { method: "DELETE" }).catch(() => {});
                  setState((s) => (s ? { ...s, style: null } : s));
                }}
                className="h-10 rounded-full bg-white/10 px-4 text-[14px] font-medium"
              >
                Forget
              </button>
            )}
          </div>
          <p className="mt-2 text-[11.5px] text-white/40">Re-learns by itself every week while your stand-in is on.</p>
        </Card>

        {msg && <p className={`mt-3 text-center text-[13px] ${msg.ok ? "text-[var(--accent-soft)]" : "text-red-300"}`}>{msg.text}</p>}

        <div className="mt-6 space-y-2 px-1 text-[12px] leading-relaxed text-white/45">
          <p>• Its replies look like yours to {first}. You&apos;ll see <Sparkles className="inline h-3 w-3 -translate-y-px" /> AI on them.</p>
          <p>• Learning your style sends a sample of your own messages (never your friends&apos;) to the AI once a week. Only the resulting description is kept.</p>
          <p>• It won&apos;t agree to plans, money or promises for you, and if {first} sincerely asks whether it&apos;s an AI, it won&apos;t deny it.</p>
          <p>• While it&apos;s on, messages in this chat aren&apos;t end-to-end encrypted: the AI needs to read them. Your phone also shares this chat&apos;s last 500 messages so it can look things up; that copy is deleted when you turn it off. Your other chats stay encrypted.</p>
          <p>• It opens messages (blue ticks), shows you online and types at a human pace. It can also play, pause and skip songs in your Duet.</p>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Chat theme                                                          */
/* ------------------------------------------------------------------ */

/** A tiny phone screen showing a wallpaper with their bubble and mine. */
function ThemePreview({ wallpaper, bubble, selected, onClick, label }: { wallpaper: Wallpaper; bubble?: string; selected: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      aria-pressed={selected}
      className={`gradient-chat relative isolate h-[176px] w-[100px] shrink-0 overflow-hidden rounded-[18px] transition active:scale-95 ${
        selected ? "ring-[3px] ring-white ring-offset-2 ring-offset-ui-raised" : ""
      }`}
    >
      <WallpaperLayer wallpaper={wallpaper} />
      <span className="absolute left-3 top-9 h-6 w-14 rounded-[10px] rounded-bl-[3px] bg-[#2a2a2d]" />
      <span className="absolute right-3 top-[70px] h-6 w-14 rounded-[10px] rounded-br-[3px]" style={{ background: bubble ?? "#4b4e59" }} />
      {selected && (
        <span className="absolute bottom-4 left-1/2 grid h-7 w-7 -translate-x-1/2 place-items-center rounded-full bg-white text-black">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
      )}
    </button>
  );
}

function ThemePage({
  conversationId,
  back,
  openBubble,
  onWallpaper,
}: {
  conversationId: string;
  back: () => void;
  openBubble: () => void;
  onWallpaper?: () => void;
}) {
  const current = useWallpaperFor(conversationId);
  const own = useWallpapers((s) => !!s.map[conversationId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const apply = async (w: Wallpaper | null) => {
    setBusy(true);
    setError("");
    try {
      await saveWallpaper(conversationId, w);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't change it");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <TopBar title="Chat theme" onBack={back} />
      <div className={`no-scrollbar min-h-0 flex-1 overflow-y-auto pb-8 ${busy ? "opacity-70" : ""}`}>
        <p className="mb-2 mt-3 px-5 text-[15px] font-semibold text-white/55">Themes</p>
        <div className="mx-4 rounded-[24px] bg-ui-raised py-4">
          <div className="no-scrollbar grid auto-cols-[100px] grid-flow-col grid-rows-2 gap-3 overflow-x-auto px-4 py-1">
            <ThemePreview label="Default" wallpaper={{ kind: "theme" }} selected={current.kind === "theme" && !current.bubble} onClick={() => void apply(null)} />
            {CHAT_THEMES.map((t) => (
              <ThemePreview
                key={t.id}
                label={t.label}
                wallpaper={t.wallpaper}
                bubble={t.bubble}
                selected={sameTheme(current, t)}
                onClick={() => void apply({ ...t.wallpaper, bubble: t.bubble } as Wallpaper)}
              />
            ))}
          </div>
        </div>
        <p className="mt-2 px-5 text-[13px] text-white/45">The chat bubble and wallpaper will both change. Only you see them.</p>

        <p className="mb-2 mt-6 px-5 text-[15px] font-semibold text-white/55">Customize</p>
        <div className="px-4">
          <Card>
            <Row
              icon={<BubbleIcon />}
              label="Chat bubble"
              onClick={openBubble}
              trailing={<span className="h-8 w-8 rounded-full ring-1 ring-white/20" style={{ background: current.bubble ?? "#4b4e59" }} />}
            />
            <Row
              icon={<ImageIcon />}
              label="Wallpaper"
              onClick={onWallpaper}
              trailing={
                <span className="gradient-chat relative isolate block h-10 w-7 overflow-hidden rounded-md ring-1 ring-white/20">
                  <WallpaperLayer wallpaper={current} />
                </span>
              }
            />
          </Card>
          {own && (
            <Card className="mt-4">
              <Row icon={<span />} label="Back to my default" chevron={false} onClick={() => void apply(null)} />
            </Card>
          )}
          {error && <p className="mt-3 text-center text-[13px] text-red-300">{error}</p>}
        </div>
      </div>
    </>
  );
}

function BubblePage({ conversationId, back }: { conversationId: string; back: () => void }) {
  const current = useWallpaperFor(conversationId);
  const [busy, setBusy] = useState(false);
  const pick = async (bubble: string | undefined) => {
    setBusy(true);
    try {
      const next = { ...current } as Wallpaper;
      if (bubble) next.bubble = bubble;
      else delete next.bubble;
      await saveWallpaper(conversationId, next);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <TopBar title="Chat bubble" onBack={back} />
      <div className={`px-4 ${busy ? "opacity-70" : ""}`}>
        <div className="gradient-chat relative isolate mx-auto mt-2 flex h-44 flex-col justify-center gap-2 overflow-hidden rounded-[22px] px-4" style={bubbleStyle(current)} data-bubble={current.bubble ? "" : undefined}>
          <WallpaperLayer wallpaper={current} />
          <span className="max-w-[70%] self-start rounded-[16px] bg-ui-bubble px-3.5 py-2 text-[14px]">How do my messages look?</span>
          <span className="max-w-[70%] self-end rounded-[16px] bg-ui-glass/80 px-3.5 py-2 text-[14px]">Like this 😎</span>
        </div>
        <Card className="mt-4 p-4">
          <div className="grid grid-cols-7 gap-3">
            <button
              onClick={() => void pick(undefined)}
              aria-label="Default"
              className={`grid aspect-square place-items-center rounded-full bg-[#4b4e59] text-[10px] font-semibold ${!current.bubble ? "ring-[3px] ring-white ring-offset-2 ring-offset-ui-raised" : ""}`}
            >
              Auto
            </button>
            {BUBBLE_COLORS.map((c) => (
              <button
                key={c}
                onClick={() => void pick(c)}
                aria-label={`Bubble color ${c}`}
                className={`aspect-square rounded-full transition active:scale-90 ${current.bubble === c ? "ring-[3px] ring-white ring-offset-2 ring-offset-ui-raised" : ""}`}
                style={{ background: c }}
              />
            ))}
          </div>
        </Card>
        <p className="mt-2 px-1 text-[12.5px] text-white/45">Your messages in this chat. Their messages turn dark grey so both read well.</p>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Icons (line, 24px)                                                  */
/* ------------------------------------------------------------------ */

type IP = React.SVGProps<SVGSVGElement>;
const svg = (p: IP, d: React.ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6" aria-hidden {...p}>
    {d}
  </svg>
);
const Chevron = (p: IP) => svg(p, <path d="M9 5l7 7-7 7" />);
const ImageIcon = (p: IP) => svg(p, <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="1.8" /><path d="M21 16l-5-5-9 9" /></>);
const BellIcon = (p: IP) => svg(p, <><path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9" /><path d="M10 20a2.2 2.2 0 0 0 4 0" /></>);
const PaletteIcon = (p: IP) =>
  svg(p, <><path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.9 1.5-1.9-.4-1.2.4-2.1 1.6-2.1H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10z" /><circle cx="7.5" cy="11" r="1.2" /><circle cx="10.5" cy="7" r="1.2" /><circle cx="15" cy="7.5" r="1.2" /></>);
const TagIcon = (p: IP) => svg(p, <><path d="M3 12V4h8l10 10-8 8L3 12z" /><circle cx="7.5" cy="8.5" r="1.3" /></>);
const TimerIcon = (p: IP) => svg(p, <><circle cx="12" cy="13" r="8" strokeDasharray="3 2.2" /><path d="M12 13l3-3M10 2h4" /></>);
const LockIcon = (p: IP) => svg(p, <><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" /></>);
const BlockIcon = (p: IP) => svg(p, <><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6l12.8 12.8" /></>);
const SparkleIcon = (p: IP) => svg(p, <><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" /></>);
const BubbleIcon = (p: IP) => svg(p, <path d="M4 12a8 7 0 1 1 3.5 5.8L4 19l1.2-3.3A6.6 6.6 0 0 1 4 12z" />);
const StatusIcon = (p: IP) => svg(p, <><circle cx="12" cy="12" r="9" strokeDasharray="4 2.5" /><circle cx="12" cy="12" r="4" /></>);
