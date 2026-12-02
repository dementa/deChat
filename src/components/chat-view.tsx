"use client";

import { Ban, Check, FolderOpen, Hand, Lock, LockOpen, Plus, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Avatar, GroupAvatar } from "./avatar";
import { RoomSheet } from "./room-sheets";
import { ProfileSheet } from "./profile-sheet";
import { bubbleStyle, useWallpaperFor, WallpaperLayer, WallpaperSheet } from "./wallpaper";
import { MyFilesSheet } from "./my-files";
import { useShallow } from "zustand/react/shallow";
import { createPortal } from "react-dom";
import { api, isTyping, useChatStore, useNow } from "./chat-store";
import { fileBlob, useChatSealing } from "./secure";
import { Ticks, type Tick } from "./ticks";
import { startCall } from "./call";
import { DuetReactions, DuetStatus } from "./duet";
import { useKeyboardOpen } from "./use-keyboard";
import { FileCard, isVisual, Media, mediaBox, mediaKind } from "./attachment";
import {
  MicIcon,
  RecordingBar,
  useVoiceRecorder,
  voiceSupported,
  VoicePlayer,
  type VoiceNote,
} from "./voice";
import {
  ArrowLeft,
  CloseIcon,
  ChevronDown,
  SearchIcon,
  FileIcon,
  HeadphonesIcon,
  PaperclipIcon,
  PhoneIcon,
  SendIcon,
  SmileIcon,
  VideoIcon,
} from "./icons";
import { formatBytes, formatClock, formatDayLabel } from "@/lib/format";
import { CALL_PREFIX, EDIT_WINDOW_MS, LIMITS, NOTE_PREFIX, type Message, type Sticker } from "@/lib/types";
import { isSaved, StickerPicker, useStickers } from "./sticker-picker";
import { IconText } from "./preview-icon";
import { DeleteSheet } from "./delete-sheet";
import { ContextBar, jumpToMessage, MessageShell, QuoteBlock, type ComposerContext } from "./message-actions";

export function ChatView({ id }: { id: string }) {
  // Subscribe only to this chat's slice of the store.
  const me = useChatStore((s) => s.me);
  const conversation = useChatStore((s) => s.conversations.find((c) => c.id === id));
  const loaded = useChatStore((s) => s.loaded);
  const fullThread = useChatStore((s) => s.messages[id]);
  const typingUntil = useChatStore((s) => s.typing[id]);
  const uploadError = useChatStore((s) => s.uploadError);
  const duetOn = useChatStore((s) => !!s.duets[id]);
  // A group chat: several people. `room` has its members for the people sheet.
  const group = conversation?.kind === "group";
  const room = useChatStore((s) => s.rooms.find((r) => r.id === id));
  const [roomSheet, setRoomSheet] = useState(false);
  const [profile, setProfile] = useState(false);
  // Arrived from a friend's photo in the chat list or Circle (?profile=1): open their profile.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("profile") !== "1") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time: honour the link we arrived with
    setProfile(true);
    q.delete("profile");
    window.history.replaceState(null, "", `${window.location.pathname}${q.size ? `?${q}` : ""}`);
  }, [id]);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  /** Search in this chat: query and which match (0 = newest) is shown. */
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState(0);
  const wallpaper = useWallpaperFor(id);
  const memberKey = useChatStore((s) => {
    const c = s.conversations.find((x) => x.id === id);
    return c ? [...new Set([s.me.id, ...(c.members?.map((u) => u.id) ?? [c.other.id])])].sort().join(",") : "";
  });
  const sealing = useChatSealing(memberKey ? memberKey.split(",") : []);
  /** "My files": send something already uploaded. */
  const [reusing, setReusing] = useState(false);
  const otherId = group ? undefined : conversation?.other.id;
  const isOnline = useChatStore((s) => (otherId ? s.online.has(otherId) : false));
  const { circleLoaded, inCircle, incoming, outgoing, blocked } = useChatStore(
    useShallow((s) => ({
      circleLoaded: s.circleLoaded,
      blocked: otherId ? s.blockedIds.has(otherId) : false,
      inCircle: otherId ? s.circleIds.has(otherId) : false,
      incoming: otherId ? s.circle.incoming.some((u) => u.id === otherId) : false,
      outgoing: otherId ? s.circle.outgoing.some((u) => u.id === otherId) : false,
    })),
  );
  // Actions never change, so reading them once doesn't subscribe to anything.
  const {
    loadMessages,
    send,
    sendFile,
    sendSticker,
    clearUploadError,
    retry,
    notifyTyping,
    setActive,
    addToCircle,
    removeFromCircle,
    loadDuet,
    editMessage,
    deleteMessage,
  } = useChatStore.getState();
  const router = useRouter();
  const openDuet = () => router.push(`/c/${id}/duet`);
  const typingNow = isTyping({ [id]: typingUntil ?? 0 }, id);
  const now = useNow();
  // Disappearing messages leave the screen when their time is up (the server deletes them soon after).
  const thread = useMemo(() => (fullThread && now ? fullThread.filter((m) => !m.expiresAt || m.expiresAt > now) : fullThread), [fullThread, now]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!searching || !q || !thread) return [];
    return thread
      .filter((m) => !m.viewOnce && !m.locked && (m.text.toLowerCase().includes(q) || (m.file?.name.toLowerCase().includes(q) ?? false)))
      .map((m) => m.id)
      .reverse();
  }, [query, searching, thread]);
  const showHit = (i: number) => {
    setHit(i);
    if (matches[i]) jumpToMessage(scrollRef.current, matches[i]);
  };

  const [loadError, setLoadError] = useState(false);
  const [notice, setNotice] = useState("");
  const [staged, setStaged] = useState<File[]>([]);
  /** Send the staged photos/videos as view once. */
  const [viewOnce, setViewOnce] = useState(false);
  const [context, setContext] = useState<ComposerContext>(null);
  const [dragging, setDragging] = useState(false);
  const stage = (files: Iterable<File>) => {
    // Copy now: a FileList is emptied once the input is reset or the drop event ends.
    const list = [...files];
    setStaged((s) => [...s, ...list].slice(0, 10));
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  /** The message whose "Delete" was picked (the sheet asks: for me / for everyone). */
  const [deleting, setDeleting] = useState<Message | null>(null);
  const atBottom = useRef(true);
  const initialScroll = useRef(true);

  useEffect(() => {
    loadDuet(id).catch(() => {});
  }, [id, loadDuet]);

  useEffect(() => {
    setActive(id);
    initialScroll.current = true;
    loadMessages(id).catch(() => setLoadError(true));
    return () => setActive(null);
  }, [id, setActive, loadMessages]);

  // Stick to the bottom on new messages when already there, or when I sent it.
  // Only a *new* last message may pull the view down — never a read receipt,
  // reaction, edit or status change, or the reader gets yanked out of history.
  const lastMsg = thread?.[thread.length - 1];
  const lastSeenId = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !thread) return;
    const isNew = lastMsg?.id !== lastSeenId.current;
    lastSeenId.current = lastMsg?.id;
    if (initialScroll.current) {
      el.scrollTop = el.scrollHeight;
      initialScroll.current = false;
      atBottom.current = true;
    } else if (isNew && (atBottom.current || lastMsg?.senderId === me.id)) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [thread, lastMsg?.id, lastMsg?.senderId, me.id]);

  // Typing indicator appearing/disappearing: follow it only if already at the bottom.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && atBottom.current) el.scrollTo({ top: el.scrollHeight });
  }, [typingNow]);

  const toast = notice || uploadError;
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => {
      setNotice("");
      clearUploadError();
    }, 3000);
    return () => window.clearTimeout(t);
  }, [toast, clearUploadError]);

  if (loaded && !conversation) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-white">
        <p className="text-lg font-semibold">Chat not found</p>
        <p className="text-sm text-white/50">
          It may have been removed, or you don&apos;t have access.
        </p>
        <Link
          href="/"
          className="mt-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black"
        >
          Back to chats
        </Link>
      </div>
    );
  }

  const other = conversation?.other;
  const allowed = group || !other || !circleLoaded || inCircle;
  const members = conversation?.members ?? [];
  /** First name of whoever sent a message ("You" for me). */
  const nameOf = (userId: string) =>
    userId === me.id
      ? "You"
      : group
        ? (members.find((u) => u.id === userId)?.name.split(" ")[0] ?? "Someone")
        : (other?.name.split(" ")[0] ?? "");
  const [first, ...rest] = (other?.name ?? "").split(" ");
  const readAt = conversation?.otherLastReadAt ?? 0;
  const deliveredAt = Math.max(conversation?.otherDeliveredAt ?? 0, readAt);
  /** WhatsApp-style ticks for my messages: ✓ sent, ✓✓ delivered, blue ✓✓ read. */
  const tickOf = (m: Message): Tick | undefined =>
    m.senderId !== me.id || m.status === "failed"
      ? undefined
      : m.status === "sending"
        ? "sending"
        : m.createdAt <= readAt
          ? "read"
          : m.createdAt <= deliveredAt
            ? "delivered"
            : "sent";

  return (
    <div
      className="flex h-full flex-col bg-black text-white"
      onDragOver={(e) => {
        if (!allowed || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node))
          setDragging(false);
      }}
      onDrop={(e) => {
        if (!allowed || !e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        stage(e.dataTransfer.files);
      }}
    >
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 grid place-items-center bg-black/60 backdrop-blur-sm">
          <p className="rounded-2xl bg-white/10 px-6 py-4 text-sm font-medium ring-1 ring-white/20">
            Drop to attach
          </p>
        </div>
      )}
      {roomSheet && room && (
        <RoomSheet
          room={room}
          onClose={() => setRoomSheet(false)}
          onWallpaper={() => {
            setRoomSheet(false);
            setWallpaperOpen(true);
          }}
        />
      )}
      {wallpaperOpen && <WallpaperSheet chatId={id} onClose={() => setWallpaperOpen(false)} />}
      {profile && conversation && !group && (
        <ProfileSheet
          user={conversation.other}
          conversationId={id}
          onClose={() => setProfile(false)}
          onWallpaper={() => {
            setProfile(false);
            setWallpaperOpen(true);
          }}
          onSearch={() => {
            setProfile(false);
            setSearching(true);
          }}
          onCall={(video) => {
            setProfile(false);
            void startCall(id, conversation.other, { video });
          }}
        />
      )}
      {reusing && (
        <MyFilesSheet
          title="Send from my files"
          onClose={() => setReusing(false)}
          onPick={(f) => {
            setReusing(false);
            const reply = context?.kind === "reply" ? context.message : null;
            if (reply) setContext(null);
            useChatStore.getState().sendExisting(id, f, "", reply);
          }}
        />
      )}
      <div
        className="gradient-chat relative isolate flex min-h-0 flex-1 flex-col overflow-hidden rounded-b-[30px] lg:mx-3 lg:mt-3 lg:rounded-[28px]"
        style={bubbleStyle(wallpaper)}
        data-bubble={wallpaper.bubble ? "" : undefined}
      >
        <WallpaperLayer wallpaper={wallpaper} />
        {searching && (
          <div className="absolute inset-x-0 top-0 z-30 flex items-center gap-2 bg-ui-base/95 px-3 pb-3 pt-[max(env(safe-area-inset-top),12px)] shadow-lg backdrop-blur-md lg:rounded-t-[28px]">
            <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-ui-field px-4 ring-1 ring-white/15">
              <SearchIcon className="h-4 w-4 shrink-0 text-white/60" />
              <input
                autoFocus
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHit(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") showHit(Math.min(hit + (matches[hit] ? 1 : 0), Math.max(0, matches.length - 1)));
                  if (e.key === "Escape") setSearching(false);
                }}
                placeholder="Search this chat"
                aria-label="Search this chat"
                className="w-full bg-transparent text-[15px] placeholder:text-white/40 focus:outline-none"
              />
              {query.trim() && <span className="shrink-0 text-[12px] tabular-nums text-white/50">{matches.length ? `${hit + 1} of ${matches.length}` : "None"}</span>}
            </label>
            <button
              onClick={() => showHit(Math.min(hit + 1, matches.length - 1))}
              disabled={hit >= matches.length - 1}
              aria-label="Older match"
              className="grid h-10 w-10 place-items-center rounded-full bg-ui-raised disabled:opacity-30"
            >
              <ChevronDown className="h-5 w-5 rotate-180" />
            </button>
            <button
              onClick={() => showHit(Math.max(hit - 1, 0))}
              disabled={hit <= 0}
              aria-label="Newer match"
              className="grid h-10 w-10 place-items-center rounded-full bg-ui-raised disabled:opacity-30"
            >
              <ChevronDown className="h-5 w-5" />
            </button>
            <button
              onClick={() => {
                setSearching(false);
                setQuery("");
              }}
              className="h-10 shrink-0 px-2 text-[14px] font-medium text-[var(--accent)]"
            >
              Done
            </button>
          </div>
        )}
        {duetOn && <DuetReactions conversationId={id} rise={-360} />}
        <header className="flex shrink-0 flex-wrap items-start gap-x-3 px-4 pb-3 pt-[max(env(safe-area-inset-top),16px)] lg:px-6 lg:pt-5">
          <Link
            href="/"
            aria-label="Back to chats"
            className="mt-2 grid h-7 w-7 shrink-0 place-items-center text-white/90 lg:hidden"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          {other && group ? (
            <>
              <button onClick={() => room && setRoomSheet(true)} aria-label="Group info" className="mt-0.5 shrink-0">
                <GroupAvatar members={members} meId={me.id} size={38} />
              </button>
              <button onClick={() => room && setRoomSheet(true)} className="min-w-0 flex-1 text-left">
                <h1 className="truncate text-[26px] font-semibold leading-[1.05] tracking-[-0.035em]">{other.name}</h1>
                {!duetOn && (
                  <p className="mt-1 truncate text-[11.5px] text-white/70">
                    {typingNow ? "typing…" : members.map((u) => (u.id === me.id ? "You" : u.name.split(" ")[0])).join(", ")}
                  </p>
                )}
              </button>
            </>
          ) : other ? (
            <>
              <button onClick={() => setProfile(true)} aria-label={`${other.name}'s profile`} className="mt-0.5 shrink-0 rounded-full">
                <Avatar user={other} size={36} online={isOnline} ring="border-[#8f939c]" className="rounded-full ring-2 ring-white/70" />
              </button>
              <button onClick={() => setProfile(true)} className="min-w-0 flex-1 text-left">
                <h1 className="truncate text-[26px] font-semibold leading-[0.98] tracking-[-0.035em]">
                  {first}
                  {rest.length > 0 && (
                    <>
                      <br />
                      <span className="text-white/75">{rest.join(" ")}</span>
                    </>
                  )}
                </h1>
                {!(allowed && duetOn) && (
                  <p className="mt-1 text-[11.5px] text-white/70">
                    {typingNow
                      ? "typing…"
                      : isOnline
                        ? "Online"
                        : `@${other.username}`}
                  </p>
                )}
              </button>
            </>
          ) : null}
          {other ? (
            <>
              {allowed && duetOn && (
                // The song sits in the status line under the name, running under the buttons too,
                // so the chat keeps the whole screen.
                <div className="order-last min-w-0 basis-full pl-[76px] lg:pl-[48px]">
                  <DuetStatus conversationId={id} otherName={other.name} onOpen={openDuet} />
                </div>
              )}
            </>
          ) : (
            <div className="flex-1">
              <div className="h-6 w-32 animate-pulse rounded bg-white/20" />
            </div>
          )}
          <div className="mt-1 flex shrink-0 gap-1.5">
            {allowed && other && (
              <button
                aria-label={duetOn ? "Duet controls" : "Start a Duet"}
                title={duetOn ? "Duet controls" : "Duet: listen together"}
                onClick={openDuet}
                className={`grid h-9 w-11 place-items-center rounded-full ring-1 backdrop-blur-md transition ${
                  duetOn
                    ? "bg-white text-black ring-white"
                    : "bg-ui-glass/70 ring-white/15 hover:bg-ui-glass"
                }`}
              >
                <HeadphonesIcon className="h-4 w-4" />
              </button>
            )}
            {(group ? [] : [
              { label: "Voice call", Icon: PhoneIcon },
              { label: "Video call", Icon: VideoIcon },
            ]).map(({ label, Icon }) => (
              <button
                key={label}
                aria-label={label}
                onClick={() => {
                  if (!other || !allowed) return setNotice(blocked ? "Unblock them to call" : "You can only call people in your circle");
                  void startCall(id, other, { video: label === "Video call" });
                }}
                className="grid h-9 w-11 place-items-center rounded-full bg-ui-glass/70 ring-1 ring-white/15 backdrop-blur-md transition hover:bg-ui-glass"
              >
                <Icon className="h-4 w-4" />
              </button>
            ))}
          </div>
        </header>


        {toast && (
          <div className="absolute left-1/2 top-24 z-10 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-xs text-white backdrop-blur animate-[pop-in_150ms_ease-out]">
            {toast}
          </div>
        )}

        <div
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            atBottom.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
          className="no-scrollbar flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-2 lg:px-6"
        >
          <div className="mx-auto flex max-w-3xl flex-col">
            {loadError && !thread && (
              <p className="py-10 text-center text-sm text-white/80">
                Couldn&apos;t load messages.{" "}
                <button
                  className="underline"
                  onClick={() => {
                    setLoadError(false);
                    loadMessages(id).catch(() => setLoadError(true));
                  }}
                >
                  Try again
                </button>
              </p>
            )}
            {!thread && !loadError && (
              <p className="py-10 text-center text-sm text-white/70">
                Loading messages…
              </p>
            )}
            {conversation?.plain ? (
              <p className="mx-auto mb-1 mt-1 max-w-[320px] rounded-xl bg-black/20 px-3 py-1.5 text-center text-[11px] leading-snug text-white/70 backdrop-blur-sm">
                {conversation.standin?.on
                  ? <><Sparkles className="mr-1 inline h-3 w-3 -translate-y-px" />Your AI stand-in is on here. Messages in this chat aren&apos;t end-to-end encrypted while it is.</>
                  : <><LockOpen className="mr-1 inline h-3 w-3 -translate-y-px" />Messages in this chat aren&apos;t end-to-end encrypted.</>}
              </p>
            ) : sealing && (
              <p className="mx-auto mb-1 mt-1 max-w-[320px] rounded-xl bg-black/20 px-3 py-1.5 text-center text-[11px] leading-snug text-white/70 backdrop-blur-sm">
                {sealing.on
                  ? <><Lock className="mr-1 inline h-3 w-3 -translate-y-px" />Messages here are end-to-end encrypted. Only the people in this chat can read them.</>
                  : <><LockOpen className="mr-1 inline h-3 w-3 -translate-y-px" />{`Not encrypted yet: ${sealing.waitingFor
                      .map((u) => (group ? (members.find((x) => x.id === u)?.name.split(" ")[0] ?? "someone") : other?.name.split(" ")[0]))
                      .join(", ")} needs to open the updated deChat.`}</>}
              </p>
            )}
            {thread?.length === 0 && other && group && (
              <div className="py-16 text-center">
                <GroupAvatar members={members} meId={me.id} size={64} className="mx-auto" />
                <p className="mt-3 text-[15px] font-semibold">This is the start of {other.name}</p>
                <p className="mt-1 text-sm text-white/70">Say hi to everyone <Hand className="inline h-3.5 w-3.5 -translate-y-px" /> or start a Duet together</p>
              </div>
            )}
            {thread?.length === 0 && other && !group && (
              <div className="py-16 text-center">
                <Avatar user={other} size={64} className="mx-auto" />
                <p className="mt-3 text-[15px] font-semibold">
                  This is the start of your chat with {other.name.split(" ")[0]}
                </p>
                <p className="mt-1 text-sm text-white/70">Say hi <Hand className="inline h-3.5 w-3.5 -translate-y-px" /></p>
              </div>
            )}
            {thread?.map((m, i) => {
              const prev = thread[i - 1];
              const newDay =
                !prev ||
                new Date(prev.createdAt).toDateString() !==
                  new Date(m.createdAt).toDateString();
              const grouped =
                !newDay &&
                prev?.senderId === m.senderId &&
                m.createdAt - prev.createdAt < 5 * 60_000;
              // Groups: the sender's name above each run of their messages.
              const showName = group && m.senderId !== me.id && !grouped;
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <div className="my-4 flex justify-center">
                      <span className="rounded-full bg-black/15 px-3 py-1 text-[10.5px] font-medium text-white/85 backdrop-blur-sm">
                        {formatDayLabel(m.createdAt, now)}
                      </span>
                    </div>
                  )}
                  {showName && <p className="ml-1 mt-4 text-[11.5px] font-medium text-white/65">{nameOf(m.senderId)}</p>}
                  <Bubble
                    message={m}
                    mine={m.senderId === me.id}
                    grouped={grouped || showName}
                    tick={tickOf(m)}
                    onRetry={() => retry(m)}
                    onCallBack={other && allowed && !group ? () => void startCall(id, other, { video: /video/i.test(m.text) }) : undefined}
                    nameOf={nameOf}
                    onReply={allowed && !m.status ? () => setContext({ kind: "reply", message: m }) : undefined}
                    onEdit={
                      allowed && m.senderId === me.id && !m.status && !m.sticker && now - m.createdAt < EDIT_WINDOW_MS
                        ? () => setContext({ kind: "edit", message: m })
                        : undefined
                    }
                    onDelete={!m.status ? () => setDeleting(m) : undefined}
                    onJump={(target) => {
                      if (!jumpToMessage(scrollRef.current, target)) setNotice("That message is too far back");
                    }}
                  />
                </Fragment>
              );
            })}
            {typingNow && (
              <div className="mt-1.5 flex justify-start">
                <div
                  className="flex gap-1 rounded-[12px] bg-ui-bubble px-3 py-2.5 backdrop-blur-sm"
                  aria-label="Typing"
                >
                  {[0, 1, 2].map((d) => (
                    <span
                      key={d}
                      className="h-1.5 w-1.5 animate-bounce rounded-full bg-white/80"
                      style={{ animationDelay: `${d * 120}ms` }}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {deleting && (
        <DeleteSheet
          message={deleting}
          mine={deleting.senderId === me.id}
          onClose={() => setDeleting(null)}
          onDelete={(scope) => {
            const m = deleting;
            setDeleting(null);
            deleteMessage(m, scope)
              .then(() => setNotice(scope === "me" ? "Deleted for you" : "Deleted for everyone"))
              .catch((e) => setNotice(e instanceof Error ? e.message : "Couldn't delete that"));
          }}
        />
      )}

      {allowed ? (
        <Composer
          context={context}
          contextName={context && context.message.senderId === me.id ? "yourself" : context ? nameOf(context.message.senderId) : ""}
          onCancelContext={() => setContext(null)}
          onSend={(text) => {
            const ctx = context;
            setContext(null);
            if (ctx?.kind === "edit") {
              editMessage(ctx.message, text).catch((e) => setNotice(e instanceof Error ? e.message : "Couldn't edit"));
              return;
            }
            const reply = ctx?.kind === "reply" ? ctx.message : null;
            if (!staged.length) return send(id, text, reply);
            staged.forEach((f, i) => void sendFile(id, f, i === 0 ? text : "", undefined, i === 0 ? reply : null, viewOnce));
            setStaged([]);
            setViewOnce(false);
          }}
          onTyping={() => notifyTyping(id)}
          onVoice={(note) => {
            const reply = context?.kind === "reply" ? context.message : null;
            setContext(null);
            void sendFile(id, note.file, "", { duration: note.duration, waveform: note.waveform }, reply);
          }}
          onReuse={() => setReusing(true)}
          onSticker={(st) => {
            const reply = context?.kind === "reply" ? context.message : null;
            setContext(null);
            sendSticker(id, st, reply);
          }}
          onError={setNotice}
          disabled={!conversation}
          staged={staged}
          onStage={stage}
          onUnstage={(i) => {
            setStaged((s) => s.filter((_, j) => j !== i));
            if (staged.length <= 1) setViewOnce(false);
          }}
          viewOnce={viewOnce}
          onViewOnce={() => setViewOnce((v) => !v)}
        />
      ) : (
        other && (
          <OutsideCircle
            name={other.name.split(" ")[0]}
            blocked={blocked}
            onUnblock={() => useChatStore.getState().unblockUser(other.id)}
            incoming={incoming}
            outgoing={outgoing}
            onAdd={() => addToCircle(other.id)}
            onRemove={() => removeFromCircle(other.id)}
          />
        )
      )}
    </div>
  );
}

function Bubble({
  message: m,
  mine,
  grouped,
  tick,
  onRetry,
  onCallBack,
  nameOf,
  onReply,
  onEdit,
  onDelete,
  onJump,
}: {
  message: Message;
  mine: boolean;
  grouped: boolean;
  tick?: Tick;
  onRetry: () => void;
  onCallBack?: () => void;
  nameOf: (userId: string) => string;
  onReply?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onJump: (messageId: string) => void;
}) {
  if (!m.file && m.text.startsWith(CALL_PREFIX)) {
    const missed = /Missed|Declined|failed/.test(m.text);
    return (
      <div className={`flex ${mine ? "justify-end" : "justify-start"} ${grouped ? "mt-1.5" : "mt-4"} animate-[pop-in_200ms_ease-out]`}>
        <div
          className={`flex items-center gap-2.5 rounded-[16px] py-2 pl-2 pr-2 backdrop-blur-sm ${mine ? "bg-ui-glass/80" : "bg-ui-bubble"}`}
        >
          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${missed ? "bg-[#ff4d5e]/90" : "bg-black/30"}`}>
            {/video/i.test(m.text) ? <VideoIcon className="h-4 w-4" /> : <PhoneIcon className={`h-4 w-4 ${missed ? "rotate-[135deg]" : ""}`} />}
          </span>
          <span className="min-w-0 pr-1">
            <span className="block text-[13px] font-semibold">{m.text.slice(CALL_PREFIX.length)}</span>
            <span className="block text-[10px] text-white/60">{formatClock(m.createdAt)}</span>
          </span>
          {onCallBack && (
            <button
              onClick={onCallBack}
              className="h-8 shrink-0 rounded-full bg-white px-3 text-[12px] font-semibold text-black transition active:scale-95"
            >
              Call back
            </button>
          )}
        </div>
      </div>
    );
  }
  const long = m.text.length > 30 || m.text.includes("\n") || !!m.replyTo;
  const time = (
    <span className="inline-flex items-center gap-1 text-[9px] text-white/60">
      {mine && m.byAi && <span title="Your AI stand-in wrote this" className="inline-flex items-center gap-0.5"><Sparkles className="h-2.5 w-2.5" /> AI ·</span>}
      {`${m.editedAt ? "edited · " : ""}${formatClock(m.createdAt)}`}
      <Ticks tick={tick} />
    </span>
  );
  const quote = m.replyTo ? (
    <QuoteBlock quote={m.replyTo} name={nameOf(m.replyTo.senderId)} onJump={() => onJump(m.replyTo!.id)} />
  ) : null;
  /** Reply/edit/copy gestures around the bubble (not while it's still sending). */
  const shell = (bubble: React.ReactNode) =>
    onReply || onDelete ? (
      <MessageShell mine={mine} onReply={onReply} onEdit={onEdit} onDelete={onDelete} text={m.text}>
        {bubble}
      </MessageShell>
    ) : (
      bubble
    );

  // Deleted for everyone: just a line saying so (it can still be removed from your own view).
  if (m.deletedAt) {
    return (
      <div data-msg={m.id} className={`flex ${mine ? "justify-end" : "justify-start"} ${grouped ? "mt-1.5" : "mt-4"}`}>
        <MessageShell mine={mine} onDelete={onDelete} text="">
          <div className={`flex items-center gap-1.5 rounded-[16px] px-3.5 py-2 text-[13px] italic text-white/55 backdrop-blur-sm ${mine ? "bg-ui-glass/50" : "bg-ui-bubble"}`}>
            <Ban className="h-3.5 w-3.5 shrink-0" />
            {mine ? "You deleted this message" : "This message was deleted"}
            <span className="ml-1 not-italic text-[9px] text-white/45">{formatClock(m.createdAt)}</span>
          </div>
        </MessageShell>
      </div>
    );
  }

  if (!m.file && m.text.startsWith(NOTE_PREFIX)) {
    return (
      <div data-msg={m.id} className="my-3 flex justify-center">
        <span className="max-w-[86%] rounded-xl bg-black/20 px-3 py-1.5 text-center text-[11.5px] leading-snug text-white/80 backdrop-blur-sm">
          <IconText text={m.text} className="mr-1 inline h-3 w-3 -translate-y-px" />
        </span>
      </div>
    );
  }

  if (m.locked) {
    return (
      <div data-msg={m.id} className={`flex ${mine ? "justify-end" : "justify-start"} ${grouped ? "mt-1.5" : "mt-4"}`}>
        <div className={`rounded-[16px] px-3.5 py-2 text-[13px] italic text-white/60 backdrop-blur-sm ${mine ? "bg-ui-glass/60" : "bg-ui-bubble"}`}>
          <Lock className="mr-1 inline h-3 w-3 -translate-y-px" />Can&apos;t open this message on this device <span className="not-italic">{time}</span>
        </div>
      </div>
    );
  }

  if (m.viewOnce && m.file) {
    return (
      <div data-msg={m.id} className={`flex ${mine ? "justify-end" : "justify-start"} ${grouped ? "mt-1.5" : "mt-4"} animate-[pop-in_200ms_ease-out]`}>
        {shell(<ViewOnceBubble message={m} mine={mine} time={time} onRetry={onRetry} />)}
      </div>
    );
  }

  if (m.sticker) {
    return (
      <div
        data-msg={m.id}
        className={`flex flex-col ${mine ? "items-end" : "items-start"} ${grouped ? "mt-1.5" : "mt-4"} animate-[pop-in_200ms_ease-out]`}
      >
        {shell(
          <div className={m.status === "failed" ? "rounded-2xl ring-1 ring-red-300/70" : ""}>
            {quote && <div className="mb-1 max-w-[240px] rounded-[12px] bg-black/20 p-1">{quote}</div>}
            <StickerView sticker={m.sticker} mine={mine} sending={m.status === "sending"} />
            <div className={`mt-0.5 flex ${mine ? "justify-end" : "justify-start"}`}>
              <span className="rounded-full bg-black/25 px-1.5 py-px">{time}</span>
            </div>
          </div>,
        )}
        {m.status === "failed" && (
          <button onClick={onRetry} className="mt-1 text-[10.5px] font-medium text-red-100 underline-offset-2 hover:underline">
            Not sent · Tap to retry
          </button>
        )}
      </div>
    );
  }

  if (m.file) {
    const visual = isVisual(m.file);
    const audio = mediaKind(m.file.type) === "audio";
    const bg = mine ? "bg-ui-glass/80" : "bg-ui-bubble";
    const caption = m.text ? (
      <p className="selectable whitespace-pre-wrap break-words px-1.5 pb-0.5 pt-1.5 text-[13px] leading-[1.38]">
        {m.text}
        <span className="float-right ml-3 mt-1.5">{time}</span>
      </p>
    ) : null;
    const overlayTime = (
      <span className="text-[10px] font-medium text-white/95 drop-shadow">
        {m.status === "sending" ? "Sending…" : formatClock(m.createdAt)}
      </span>
    );
    return (
      <div
        data-msg={m.id}
        className={`flex flex-col ${mine ? "items-end" : "items-start"} ${grouped ? "mt-1.5" : "mt-4"} animate-[pop-in_200ms_ease-out]`}
      >
        {shell(
        <div
          className={`overflow-hidden rounded-[16px] p-[3px] backdrop-blur-sm ${bg} ${m.status === "failed" ? "ring-1 ring-red-300/70" : ""} ${
            visual ? "" : "max-w-[78vw] sm:max-w-[min(78vw,520px)] lg:max-w-[min(62vw,560px)]"
          }`}
          style={visual ? { width: mediaBox(m.file).width } : undefined}
        >
          {quote && <div className="px-[3px] pt-[3px]">{quote}</div>}
          {visual ? (
            <Media
              file={m.file}
              localUrl={m.localUrl}
              progress={m.progress}
              sending={m.status === "sending"}
              overlay={m.text ? null : overlayTime}
            />
          ) : audio ? (
            <VoicePlayer
              file={m.file}
              localUrl={m.localUrl}
              mine={mine}
              uploading={m.status === "sending"}
              progress={m.progress}
              time={m.text ? null : time}
            />
          ) : (
            <FileCard
              file={m.file}
              localUrl={m.localUrl}
              progress={m.progress}
              sending={m.status === "sending"}
            />
          )}
          {caption ??
            (!visual && !audio && (
              <div className="flex justify-end px-1.5 pb-0.5 pt-1">{time}</div>
            ))}
        </div>,
        )}
        {m.status === "failed" && (
          <button
            onClick={onRetry}
            className="mt-1 text-[10.5px] font-medium text-red-100 underline-offset-2 hover:underline"
          >
            Not sent · Tap to retry
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      data-msg={m.id}
      className={`flex flex-col ${mine ? "items-end" : "items-start"} ${grouped ? "mt-1.5" : "mt-4"} animate-[pop-in_200ms_ease-out]`}
    >
      {shell(
      <div
        className={`selectable max-w-[78vw] whitespace-pre-wrap break-words rounded-[12px] px-2.5 py-1.5 text-[13px] leading-[1.38] backdrop-blur-sm sm:max-w-[min(78vw,520px)] lg:max-w-[min(62vw,560px)] ${
          mine ? "bg-ui-glass/75" : "bg-ui-bubble"
        } ${m.status === "sending" ? "opacity-70" : ""} ${m.status === "failed" ? "ring-1 ring-red-300/70" : ""}`}
      >
        {quote}
        {long ? (
          <>
            <p>{m.text}</p>
            <span className="mt-0.5 block">{time}</span>
          </>
        ) : (
          <p>
            {m.text}
            <span className="ml-2 inline-block">{time}</span>
          </p>
        )}
      </div>,
      )}
      {m.status === "failed" && (
        <button
          onClick={onRetry}
          className="mt-1 text-[10.5px] font-medium text-red-100 underline-offset-2 hover:underline"
        >
          Not sent · Tap to retry
        </button>
      )}
    </div>
  );
}

function Composer({
  context,
  contextName,
  onCancelContext,
  onSend,
  onTyping,
  disabled,
  staged,
  onStage,
  onUnstage,
  onVoice,
  onSticker,
  onError,
  onReuse,
  viewOnce,
  onViewOnce,
}: {
  /** Open "My files" to send something already uploaded. */
  onReuse: () => void;
  viewOnce: boolean;
  onViewOnce: () => void;
  context: ComposerContext;
  contextName: string;
  onCancelContext: () => void;
  onSend: (text: string) => void;
  onTyping: () => void;
  onVoice: (note: VoiceNote) => void;
  onSticker: (sticker: Sticker) => void;
  onError: (message: string) => void;
  disabled: boolean;
  staged: File[];
  onStage: (files: Iterable<File>) => void;
  onUnstage: (index: number) => void;
}) {
  const [draft, setDraft] = useState("");
  const [picking, setPicking] = useState(false);
  const [attachMenu, setAttachMenu] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  /** Put an emoji where the cursor is. */
  const insertEmoji = (emoji: string) => {
    const el = ref.current;
    const at = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? at;
    setDraft(draft.slice(0, at) + emoji + draft.slice(end));
    requestAnimationFrame(() => {
      if (!el) return;
      const pos = at + emoji.length;
      el.setSelectionRange(pos, pos);
    });
  };
  const picker = useRef<HTMLInputElement>(null);
  const voice = useVoiceRecorder(onVoice);
  const keyboard = useKeyboardOpen();
  const [canRecord, setCanRecord] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setCanRecord(voiceSupported()), 0);
    return () => window.clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!voice.error) return;
    onError(voice.error);
    voice.clearError();
  }, [voice, onError]);
  const editing = context?.kind === "edit";
  const showMic = canRecord && !draft.trim() && !staged.length && !editing;

  // Editing: put the message's text in the box. Replying: just focus it.
  const contextId = context ? `${context.kind}:${context.message.id}` : "";
  const [shownContext, setShownContext] = useState("");
  if (contextId !== shownContext) {
    setShownContext(contextId);
    if (context?.kind === "edit") setDraft(context.message.text);
    else if (shownContext.startsWith("edit:")) setDraft(""); // leaving edit mode: don't keep the old text
  }
  useEffect(() => {
    if (!contextId) return;
    const el = ref.current;
    el?.focus();
    if (el && contextId.startsWith("edit:")) el.setSelectionRange(el.value.length, el.value.length);
  }, [contextId]);
  const sendVoice = async () => {
    const note = await voice.stop();
    if (note) onVoice(note);
  };

  useEffect(() => {
    // Desktop: focus the box when a chat opens. Skip on touch to avoid popping the keyboard.
    if (window.matchMedia("(pointer: fine)").matches) ref.current?.focus();
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [draft]);

  const submit = () => {
    const text = draft.trim();
    if (disabled) return;
    if (editing) {
      if (!text && !context.message.file) return;
      if (text === context.message.text) return onCancelContext();
    } else if (!text && !staged.length) return;
    onSend(text);
    setDraft("");
    ref.current?.focus();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      // With the keyboard up there's no home indicator to clear, so drop the safe-area padding.
      className={`shrink-0 px-4 pt-3.5 lg:px-6 lg:pb-4 ${keyboard ? "pb-2" : "pb-[max(env(safe-area-inset-bottom),18px)]"}`}
    >
      {context && <ContextBar context={context} name={contextName} onCancel={onCancelContext} />}
      {picking && !editing && (
        <StickerPicker
          onEmoji={insertEmoji}
          onSend={(st) => {
            onSticker(st);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
      {staged.length > 0 && !editing && (
        <div className="mx-auto mb-2.5 flex max-w-3xl items-center gap-2">
          <div className="no-scrollbar flex min-w-0 flex-1 gap-2 overflow-x-auto">
            {staged.map((f, i) => (
              <StagedFile
                key={`${f.name}-${f.size}-${f.lastModified}-${i}`}
                file={f}
                onRemove={() => onUnstage(i)}
              />
            ))}
          </div>
          {staged.some((f) => /^(image|video)\//.test(f.type)) && (
            <button
              type="button"
              onClick={onViewOnce}
              aria-pressed={viewOnce}
              aria-label="View once"
              title={viewOnce ? "View once: on" : "View once: off"}
              className={`flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold ring-1 transition active:scale-95 ${
                viewOnce ? "bg-white text-black ring-white" : "bg-ui-raised text-white/80 ring-white/15"
              }`}
            >
              <span className={`grid h-5 w-5 place-items-center rounded-full border-[1.5px] text-[11px] font-bold ${viewOnce ? "border-black" : "border-current"}`}>1</span>
              {viewOnce ? "View once" : "Once"}
            </button>
          )}
        </div>
      )}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) onStage(e.target.files);
          e.target.value = "";
          ref.current?.focus();
        }}
      />
      {voice.state === "recording" ? (
        <RecordingBar
          elapsed={voice.elapsed}
          levels={voice.levels}
          onCancel={voice.cancel}
          onSend={sendVoice}
        />
      ) : (
        <div className="relative mx-auto flex min-h-[46px] max-w-3xl items-end rounded-[24px] bg-ui-field py-1.5 pl-1.5 pr-1.5 ring-1 ring-white/15 focus-within:ring-white/30">
          {attachMenu && (
            <>
              <button type="button" aria-label="Close menu" className="fixed inset-0 z-20 cursor-default" onClick={() => setAttachMenu(false)} />
              <div role="menu" className="absolute bottom-[calc(100%+8px)] left-0 z-30 w-56 overflow-hidden rounded-2xl bg-ui-raised p-1 shadow-2xl ring-1 ring-white/12 animate-[pop-in_150ms_ease-out]">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAttachMenu(false);
                    picker.current?.click();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] hover:bg-white/[0.07]"
                >
                  <PaperclipIcon className="h-4 w-4 text-white/70" /> Upload from device
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAttachMenu(false);
                    onReuse();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] hover:bg-white/[0.07]"
                >
                  <FolderOpen className="h-4 w-4" /> From my files
                </button>
              </div>
            </>
          )}
          <button
            type="button"
            onClick={() => setAttachMenu((v) => !v)}
            disabled={disabled}
            aria-label="Attach files"
            aria-haspopup="menu"
            aria-expanded={attachMenu}
            className="grid h-[34px] w-[38px] shrink-0 place-items-center rounded-full text-white/70 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
          >
            <PaperclipIcon className="h-[18px] w-[18px]" />
          </button>
          {!editing && (
            <button
              type="button"
              onClick={() => {
                setPicking(!picking);
                if (!picking) ref.current?.blur(); // make room: the phone keyboard goes away
              }}
              disabled={disabled}
              aria-label={picking ? "Close emoji and stickers" : "Emoji, stickers and GIFs"}
              aria-expanded={picking}
              className={`grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full transition hover:bg-white/[0.08] disabled:opacity-50 ${
                picking ? "bg-white/[0.12] text-white" : "text-white/70 hover:text-white"
              }`}
            >
              <SmileIcon className="h-[19px] w-[19px]" />
            </button>
          )}
          <textarea
            ref={ref}
            rows={1}
            value={draft}
            maxLength={LIMITS.messageMax}
            onChange={(e) => {
              setDraft(e.target.value);
              if (e.target.value.trim()) onTyping();
            }}
            onPaste={(e) => {
              const files = [...e.clipboardData.files];
              if (!files.length) return;
              e.preventDefault();
              onStage(files);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape" && context) {
                e.preventDefault();
                onCancelContext();
                return;
              }
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={editing ? "Edit message..." : staged.length ? "Add a caption..." : "Your Message..."}
            aria-label="Message"
            className="no-scrollbar ml-1 min-w-0 flex-1 resize-none self-center bg-transparent py-1.5 text-[14px] leading-5 placeholder:text-white/40 focus:outline-none"
          />
          {showMic ? (
            <button
              type="button"
              onClick={voice.start}
              disabled={disabled || voice.state === "starting"}
              aria-label="Record voice message"
              className="grid h-[34px] w-[46px] shrink-0 place-items-center rounded-full bg-ui-chip text-white transition hover:bg-ui-chip-hover active:scale-95 disabled:opacity-50"
            >
              <MicIcon className="h-[18px] w-[18px]" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label={editing ? "Save edit" : "Send"}
              disabled={(editing ? !draft.trim() && !context.message.file : !draft.trim() && !staged.length) || disabled}
              className="grid h-[34px] w-[46px] shrink-0 place-items-center rounded-full bg-ui-chip text-white transition enabled:hover:bg-ui-chip-hover enabled:active:scale-95 disabled:opacity-50"
            >
              <SendIcon className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
    </form>
  );
}

/** A sticker (no bubble) or GIF in the conversation. Tap one someone sent to keep it. */
function StickerView({ sticker, mine, sending }: { sticker: Sticker; mine: boolean; sending: boolean }) {
  const saved = useStickers((s) => isSaved(s, sticker.id));
  const save = useStickers((s) => s.save);
  const [menu, setMenu] = useState(false);
  const [done, setDone] = useState(false);
  const builtin = sticker.id.startsWith("b:");
  const gif = sticker.kind === "gif";
  const ratio = gif && sticker.width && sticker.height ? sticker.height / sticker.width : 1;
  const width = gif ? Math.min(240, Math.max(140, sticker.width ?? 240)) : 150;
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => !mine && !builtin && setMenu(!menu)}
        className={`block ${gif ? "overflow-hidden rounded-[16px] bg-black/20" : ""} ${sending ? "opacity-70" : ""}`}
        style={{ width, height: Math.round(width * ratio) }}
        aria-label={gif ? "GIF" : "Sticker"}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- sticker/GIF, already sized */}
        <img src={sticker.url} alt={gif ? "GIF" : "Sticker"} draggable={false} className={`h-full w-full ${gif ? "object-cover" : "object-contain drop-shadow-lg"}`} />
      </button>
      {menu && (
        <button
          type="button"
          onClick={() => {
            if (saved || done) return setMenu(false);
            save(sticker)
              .then(() => setDone(true))
              .catch(() => {})
              .finally(() => window.setTimeout(() => setMenu(false), 900));
          }}
          className="absolute left-0 top-full z-10 mt-1 whitespace-nowrap rounded-full bg-ui-raised px-3 py-1.5 text-[12px] font-semibold shadow-lg ring-1 ring-white/15 animate-[pop-in_150ms_ease-out]"
        >
          {saved || done ? <><Check className="mr-1 inline h-3.5 w-3.5 -translate-y-px" />In your {gif ? "GIFs" : "stickers"}</> : <><Plus className="mr-1 inline h-3.5 w-3.5 -translate-y-px" />Save to my {gif ? "GIFs" : "stickers"}</>}
        </button>
      )}
    </div>
  );
}

/** A file waiting to be sent, with a thumbnail for photos. */
function StagedFile({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file.type.startsWith("image/") && !file.type.startsWith("video/"))
      return;
    const u = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- object URL must be created and revoked with the effect
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  return (
    <div className="relative flex h-16 shrink-0 items-center gap-2 overflow-hidden rounded-xl bg-ui-raised ring-1 ring-white/10 animate-[pop-in_150ms_ease-out]">
      {url && file.type.startsWith("image/") ? (
        // eslint-disable-next-line @next/next/no-img-element -- local preview
        <img src={url} alt={file.name} className="h-16 w-16 object-cover" />
      ) : url ? (
        <video src={url} muted className="h-16 w-16 object-cover" />
      ) : (
        <div className="flex max-w-[180px] items-center gap-2 pl-3 pr-8">
          <FileIcon className="h-5 w-5 shrink-0 text-white/70" />
          <span className="min-w-0">
            <span className="block truncate text-[12px] font-medium">
              {file.name}
            </span>
            <span className="block text-[10.5px] text-white/50">
              {formatBytes(file.size)}
            </span>
          </span>
        </div>
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${file.name}`}
        className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-black/70 text-white ring-1 ring-white/20"
      >
        <CloseIcon className="h-3 w-3" />
      </button>
    </div>
  );
}

/** Shown instead of the composer when this person isn't (or is no longer) in your circle. */
function OutsideCircle({
  name,
  blocked,
  onUnblock,
  incoming,
  outgoing,
  onAdd,
  onRemove,
}: {
  name: string;
  blocked: boolean;
  onUnblock: () => Promise<void>;
  incoming: boolean;
  outgoing: boolean;
  onAdd: () => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const act = (fn: () => Promise<void>) => {
    setBusy(true);
    fn().finally(() => setBusy(false));
  };
  const btn =
    "h-9 rounded-full px-4 text-[13px] font-semibold transition disabled:opacity-50";
  if (blocked) {
    return (
      <div className="shrink-0 px-4 pb-[max(env(safe-area-inset-bottom),18px)] pt-3.5 lg:px-6 lg:pb-4">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-[22px] bg-ui-field px-5 py-3 ring-1 ring-white/15">
          <p className="text-[13px] text-white/70">You blocked {name}. They can&apos;t message or call you.</p>
          <button disabled={busy} onClick={() => act(onUnblock)} className={`${btn} bg-white text-black`}>
            Unblock
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="shrink-0 px-4 pb-[max(env(safe-area-inset-bottom),18px)] pt-3.5 lg:px-6 lg:pb-4">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-[22px] bg-ui-field px-5 py-3 ring-1 ring-white/15">
        <p className="text-[13px] text-white/70">
          {incoming
            ? `${name} wants to join your circle.`
            : outgoing
              ? `Waiting for ${name} to accept your request.`
              : `${name} isn't in your circle, so you can't message each other.`}
        </p>
        <div className="flex gap-2">
          {incoming ? (
            <>
              <button
                disabled={busy}
                onClick={() => act(onRemove)}
                className={`${btn} bg-white/[0.08] ring-1 ring-white/10`}
              >
                Decline
              </button>
              <button
                disabled={busy}
                onClick={() => act(onAdd)}
                className={`${btn} bg-white text-black`}
              >
                Accept
              </button>
            </>
          ) : outgoing ? (
            <button
              disabled={busy}
              onClick={() => act(onRemove)}
              className={`${btn} bg-white/[0.08] ring-1 ring-white/10`}
            >
              Cancel request
            </button>
          ) : (
            <button
              disabled={busy}
              onClick={() => act(onAdd)}
              className={`${btn} bg-white text-black`}
            >
              Add to circle
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** A view-once photo/video: a tap-to-open pill (never a preview), then "Opened". */
function ViewOnceBubble({ message: m, mine, time, onRetry }: { message: Message; mine: boolean; time: React.ReactNode; onRetry: () => void }) {
  const meId = useChatStore((s) => s.me.id);
  const [open, setOpen] = useState(false);
  const video = m.file!.type.startsWith("video/");
  const what = video ? "Video" : "Photo";
  const openedBy = m.openedBy ?? [];
  const openedByMe = openedBy.includes(meId);
  const canOpen = !mine && !openedByMe && !m.status;
  const label = mine
    ? m.status === "failed"
      ? "Not sent"
      : m.status === "sending"
        ? `${what} · ${Math.round((m.progress ?? 0) * 100)}%`
        : openedBy.length
          ? "Opened"
          : what
    : openedByMe
      ? "Opened"
      : what;
  return (
    <>
      <button
        type="button"
        disabled={!canOpen && m.status !== "failed"}
        onClick={() => (m.status === "failed" ? onRetry() : canOpen && setOpen(true))}
        className={`flex items-center gap-2.5 rounded-[16px] py-2 pl-2 pr-3.5 text-left backdrop-blur-sm transition enabled:active:scale-[0.98] ${mine ? "bg-ui-glass/80" : "bg-ui-bubble"}`}
      >
        <span
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 text-[14px] font-bold ${
            canOpen ? "border-[var(--accent)] text-[var(--accent)]" : "border-white/30 text-white/45"
          } ${label === "Opened" ? "border-dashed" : ""}`}
        >
          1
        </span>
        <span className="min-w-0">
          <span className={`block text-[13.5px] font-semibold ${label === "Opened" ? "text-white/55" : ""}`}>{label}</span>
          <span className="flex items-center gap-1.5 text-[10px] text-white/55">
            {canOpen ? "Tap to view once ·" : null}
            {time}
          </span>
        </span>
      </button>
      {open && <ViewOnceViewer message={m} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Full screen, once. The photo/video is fetched whole into memory, the server is told it's been
 * opened (it then refuses it to me and deletes it once everyone has seen it), and it's gone on close.
 */
function ViewOnceViewer({ message: m, onClose }: { message: Message; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const video = m.file!.type.startsWith("video/");

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    openOnce(m)
      .then((blob) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Couldn't open it"));
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [m]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const block = (e: React.SyntheticEvent) => e.preventDefault();
  // On <body>: the chat pane is transformed, which would trap a fixed overlay inside it.
  return createPortal(
    <div
      role="dialog"
      aria-label="View once"
      className="keep-dark fixed inset-0 z-[70] flex flex-col bg-black text-white animate-[fade-in_150ms_ease-out]"
      onContextMenu={block}
    >
      <div className="flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),14px)]">
        <span className="flex items-center gap-2 text-[13px] font-semibold">
          <span className="grid h-6 w-6 place-items-center rounded-full border-2 border-white text-[11px]">1</span>
          View once
        </span>
        <button onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full bg-white/10">
          <CloseIcon className="h-5 w-5" />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center p-3">
        {error ? (
          <p className="px-8 text-center text-[14px] text-white/70">{error}</p>
        ) : !url ? (
          <p className="text-[13px] text-white/60">Opening…</p>
        ) : video ? (
          <video
            src={url}
            autoPlay
            playsInline
            controls
            controlsList="nodownload noplaybackrate noremoteplayback"
            disablePictureInPicture
            onContextMenu={block}
            className="max-h-full max-w-full"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- a one-time blob
          <img src={url} alt="View once photo" draggable={false} onContextMenu={block} className="pointer-events-none max-h-full max-w-full select-none object-contain" />
        )}
      </div>
      {m.text && url && <p className="px-6 pb-3 text-center text-[14px] text-white/90">{m.text}</p>}
      <p className="pb-[max(env(safe-area-inset-bottom),16px)] text-center text-[11.5px] text-white/45">It can&apos;t be opened again after you close it.</p>
    </div>,
    document.body,
  );
}

/** One download + "opened" per message, however many times the viewer mounts. */
const opening = new Map<string, Promise<Blob>>();
function openOnce(m: Message) {
  let p = opening.get(m.id);
  if (!p) {
    p = (async () => {
      const blob = await fileBlob(m.file!).catch((e: { status?: number }) => {
        throw new Error(e?.status === 404 ? "This has already been opened or has expired" : "Couldn't open it");
      });
      await api(`/api/conversations/${m.conversationId}/messages/${m.id}/open`, { method: "POST" });
      return blob;
    })();
    opening.set(m.id, p);
    // Forget it once settled and a moment has passed: it can't be opened again anyway.
    p.catch(() => {}).finally(() => window.setTimeout(() => opening.delete(m.id), 60_000));
  }
  return p;
}
