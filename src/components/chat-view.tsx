"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Avatar, GroupAvatar } from "./avatar";
import { RoomSheet } from "./room-sheets";
import { MyFilesSheet } from "./my-files";
import { useShallow } from "zustand/react/shallow";
import { isTyping, useChatStore, useNow } from "./chat-store";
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
  FileIcon,
  HeadphonesIcon,
  PaperclipIcon,
  PhoneIcon,
  SendIcon,
  SmileIcon,
  VideoIcon,
} from "./icons";
import { formatBytes, formatClock, formatDayLabel } from "@/lib/format";
import { CALL_PREFIX, EDIT_WINDOW_MS, LIMITS, type Message, type Sticker } from "@/lib/types";
import { isSaved, StickerPicker, useStickers } from "./sticker-picker";
import { ContextBar, jumpToMessage, MessageShell, QuoteBlock, type ComposerContext } from "./message-actions";

export function ChatView({ id }: { id: string }) {
  // Subscribe only to this chat's slice of the store.
  const me = useChatStore((s) => s.me);
  const conversation = useChatStore((s) => s.conversations.find((c) => c.id === id));
  const loaded = useChatStore((s) => s.loaded);
  const thread = useChatStore((s) => s.messages[id]);
  const typingUntil = useChatStore((s) => s.typing[id]);
  const uploadError = useChatStore((s) => s.uploadError);
  const duetOn = useChatStore((s) => !!s.duets[id]);
  // A group chat: several people. `room` has its members for the people sheet.
  const group = conversation?.kind === "group";
  const room = useChatStore((s) => s.rooms.find((r) => r.id === id));
  const [roomSheet, setRoomSheet] = useState(false);
  /** "My files": send something already uploaded. */
  const [reusing, setReusing] = useState(false);
  const otherId = group ? undefined : conversation?.other.id;
  const isOnline = useChatStore((s) => (otherId ? s.online.has(otherId) : false));
  const { circleLoaded, inCircle, incoming, outgoing } = useChatStore(
    useShallow((s) => ({
      circleLoaded: s.circleLoaded,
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
  } = useChatStore.getState();
  const router = useRouter();
  const openDuet = () => router.push(`/c/${id}/duet`);
  const typingNow = isTyping({ [id]: typingUntil ?? 0 }, id);
  const now = useNow();

  const [loadError, setLoadError] = useState(false);
  const [notice, setNotice] = useState("");
  const [staged, setStaged] = useState<File[]>([]);
  const [context, setContext] = useState<ComposerContext>(null);
  const [dragging, setDragging] = useState(false);
  const stage = (files: Iterable<File>) => {
    // Copy now: a FileList is emptied once the input is reset or the drop event ends.
    const list = [...files];
    setStaged((s) => [...s, ...list].slice(0, 10));
  };
  const scrollRef = useRef<HTMLDivElement>(null);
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
  const lastMsg = thread?.[thread.length - 1];
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !thread) return;
    if (initialScroll.current) {
      el.scrollTop = el.scrollHeight;
      initialScroll.current = false;
    } else if (atBottom.current || lastMsg?.senderId === me.id) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [thread, lastMsg?.id, lastMsg?.senderId, me.id, typingNow]);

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
  const lastSeenId = lastMine(
    thread,
    me.id,
    conversation?.otherLastReadAt ?? 0,
  );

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
      {roomSheet && room && <RoomSheet room={room} onClose={() => setRoomSheet(false)} />}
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
      <div className="gradient-chat relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-b-[30px] lg:mx-3 lg:mt-3 lg:rounded-[28px]">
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
              <Avatar
                user={other}
                size={36}
                online={isOnline}
                ring="border-[#8f939c]"
                className="mt-0.5 rounded-full ring-2 ring-white/70"
              />
              <div className="min-w-0 flex-1">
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
              </div>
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
                    : "bg-[#4a4d57]/70 ring-white/15 hover:bg-[#4a4d57]"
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
                  if (label === "Video call") return setNotice("Video calls are coming soon");
                  if (!other || !allowed) return setNotice("You can only call people in your circle");
                  void startCall(id, other);
                }}
                className="grid h-9 w-11 place-items-center rounded-full bg-[#4a4d57]/70 ring-1 ring-white/15 backdrop-blur-md transition hover:bg-[#4a4d57]"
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
            {thread?.length === 0 && other && group && (
              <div className="py-16 text-center">
                <GroupAvatar members={members} meId={me.id} size={64} className="mx-auto" />
                <p className="mt-3 text-[15px] font-semibold">This is the start of {other.name}</p>
                <p className="mt-1 text-sm text-white/70">Say hi to everyone 👋 or start a Duet together</p>
              </div>
            )}
            {thread?.length === 0 && other && !group && (
              <div className="py-16 text-center">
                <Avatar user={other} size={64} className="mx-auto" />
                <p className="mt-3 text-[15px] font-semibold">
                  This is the start of your chat with {other.name.split(" ")[0]}
                </p>
                <p className="mt-1 text-sm text-white/70">Say hi 👋</p>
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
                    seen={m.id === lastSeenId}
                    onRetry={() => retry(m)}
                    onCallBack={other && allowed && !group ? () => void startCall(id, other) : undefined}
                    nameOf={nameOf}
                    onReply={allowed && !m.status ? () => setContext({ kind: "reply", message: m }) : undefined}
                    onEdit={
                      allowed && m.senderId === me.id && !m.status && !m.sticker && now - m.createdAt < EDIT_WINDOW_MS
                        ? () => setContext({ kind: "edit", message: m })
                        : undefined
                    }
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
                  className="flex gap-1 rounded-[12px] bg-white/[0.22] px-3 py-2.5 backdrop-blur-sm"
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
            staged.forEach((f, i) => void sendFile(id, f, i === 0 ? text : "", undefined, i === 0 ? reply : null));
            setStaged([]);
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
          onUnstage={(i) => setStaged((s) => s.filter((_, j) => j !== i))}
        />
      ) : (
        other && (
          <OutsideCircle
            name={other.name.split(" ")[0]}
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

/** Id of my latest message the other person has read, for the "Seen" label. */
function lastMine(
  thread: Message[] | undefined,
  meId: string,
  otherReadAt: number,
) {
  if (!thread) return null;
  for (let i = thread.length - 1; i >= 0; i--) {
    const m = thread[i];
    if (m.senderId !== meId) return null; // they replied after; no receipt needed
    if (!m.status && m.createdAt <= otherReadAt) return m.id;
  }
  return null;
}

function Bubble({
  message: m,
  mine,
  grouped,
  seen,
  onRetry,
  onCallBack,
  nameOf,
  onReply,
  onEdit,
  onJump,
}: {
  message: Message;
  mine: boolean;
  grouped: boolean;
  seen: boolean;
  onRetry: () => void;
  onCallBack?: () => void;
  nameOf: (userId: string) => string;
  onReply?: () => void;
  onEdit?: () => void;
  onJump: (messageId: string) => void;
}) {
  if (!m.file && m.text.startsWith(CALL_PREFIX)) {
    const missed = /Missed|Declined|failed/.test(m.text);
    return (
      <div className={`flex ${mine ? "justify-end" : "justify-start"} ${grouped ? "mt-1.5" : "mt-4"} animate-[pop-in_200ms_ease-out]`}>
        <div
          className={`flex items-center gap-2.5 rounded-[16px] py-2 pl-2 pr-2 backdrop-blur-sm ${mine ? "bg-[#4b4e59]/80" : "bg-white/[0.22]"}`}
        >
          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${missed ? "bg-[#ff4d5e]/90" : "bg-black/30"}`}>
            <PhoneIcon className={`h-4 w-4 ${missed ? "rotate-[135deg]" : ""}`} />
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
    <span className="text-[9px] text-white/60">
      {m.status === "sending" ? "Sending…" : `${m.editedAt ? "edited · " : ""}${formatClock(m.createdAt)}`}
    </span>
  );
  const quote = m.replyTo ? (
    <QuoteBlock quote={m.replyTo} name={nameOf(m.replyTo.senderId)} onJump={() => onJump(m.replyTo!.id)} />
  ) : null;
  /** Reply/edit/copy gestures around the bubble (not while it's still sending). */
  const shell = (bubble: React.ReactNode) =>
    onReply ? (
      <MessageShell mine={mine} onReply={onReply} onEdit={onEdit} text={m.text}>
        {bubble}
      </MessageShell>
    ) : (
      bubble
    );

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
        {seen && <span className="mt-1 text-[10px] text-white/70">Seen</span>}
      </div>
    );
  }

  if (m.file) {
    const visual = isVisual(m.file);
    const audio = mediaKind(m.file.type) === "audio";
    const bg = mine ? "bg-[#4b4e59]/80" : "bg-white/[0.24]";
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
        {seen && <span className="mt-1 text-[10px] text-white/70">Seen</span>}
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
          mine ? "bg-[#4b4e59]/75" : "bg-white/[0.22]"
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
      {seen && <span className="mt-1 text-[10px] text-white/70">Seen</span>}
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
}: {
  /** Open "My files" to send something already uploaded. */
  onReuse: () => void;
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
        <div className="no-scrollbar mx-auto mb-2.5 flex max-w-3xl gap-2 overflow-x-auto">
          {staged.map((f, i) => (
            <StagedFile
              key={`${f.name}-${f.size}-${f.lastModified}-${i}`}
              file={f}
              onRemove={() => onUnstage(i)}
            />
          ))}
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
        <div className="relative mx-auto flex min-h-[46px] max-w-3xl items-end rounded-[24px] bg-[#0f0f10] py-1.5 pl-1.5 pr-1.5 ring-1 ring-white/15 focus-within:ring-white/30">
          {attachMenu && (
            <>
              <button type="button" aria-label="Close menu" className="fixed inset-0 z-20 cursor-default" onClick={() => setAttachMenu(false)} />
              <div role="menu" className="absolute bottom-[calc(100%+8px)] left-0 z-30 w-56 overflow-hidden rounded-2xl bg-[#1a1a1d] p-1 shadow-2xl ring-1 ring-white/12 animate-[pop-in_150ms_ease-out]">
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
                  <span className="w-4 text-center text-[15px] leading-none">🗂️</span> From my files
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
              className="grid h-[34px] w-[46px] shrink-0 place-items-center rounded-full bg-[#3a3b40] text-white transition hover:bg-[#4b4c53] active:scale-95 disabled:opacity-50"
            >
              <MicIcon className="h-[18px] w-[18px]" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label={editing ? "Save edit" : "Send"}
              disabled={(editing ? !draft.trim() && !context.message.file : !draft.trim() && !staged.length) || disabled}
              className="grid h-[34px] w-[46px] shrink-0 place-items-center rounded-full bg-[#3a3b40] text-white transition enabled:hover:bg-[#4b4c53] enabled:active:scale-95 disabled:opacity-50"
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
          className="absolute left-0 top-full z-10 mt-1 whitespace-nowrap rounded-full bg-[#18181b] px-3 py-1.5 text-[12px] font-semibold shadow-lg ring-1 ring-white/15 animate-[pop-in_150ms_ease-out]"
        >
          {saved || done ? `✓ In your ${gif ? "GIFs" : "stickers"}` : `＋ Save to my ${gif ? "GIFs" : "stickers"}`}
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
    <div className="relative flex h-16 shrink-0 items-center gap-2 overflow-hidden rounded-xl bg-[#1a1a1d] ring-1 ring-white/10 animate-[pop-in_150ms_ease-out]">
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
  incoming,
  outgoing,
  onAdd,
  onRemove,
}: {
  name: string;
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
  return (
    <div className="shrink-0 px-4 pb-[max(env(safe-area-inset-bottom),18px)] pt-3.5 lg:px-6 lg:pb-4">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-[22px] bg-[#0f0f10] px-5 py-3 ring-1 ring-white/15">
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
