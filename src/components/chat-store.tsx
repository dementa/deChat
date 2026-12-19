"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { previewText, uuid } from "@/lib/format";
import { sealFile, rememberFileKey } from "@/lib/e2e";
import { clearNotifications, disablePush } from "./notifications";
import { forgetKeysOf, initSecure, signOutKeys, useSecure, keyForFile, onSecureReady, openAll, openOne, seal, sealTargets } from "./secure";
import { LIMITS, type Circle, type ConversationSummary, type Duet, type DuetMedia, type FileMeta, type ReplyQuote, type Message, type ServerEvent, type Sticker, type User, type DuetRoom, DELETED_TEXT, type DuetComment } from "@/lib/types";

export type DuetAction =
  | { action: "start" | "queue"; fileId: string }
  | { action: "start" | "queue"; youtube: string }
  | { action: "start" | "queue"; link: string }
  | { action: "start" | "queue"; movie: string }
  | { action: "duration"; fileId: string; seconds: number }
  | { action: "call" }
  | { action: "unqueue"; itemId: string }
  | { action: "move"; itemId: string; to: number }
  | { action: "shuffle" }
  | { action: "react"; emoji: string }
  | { action: "next" }
  | { action: "prev" }
  | { action: "repeat"; mode: "off" | "all" | "one" }
  | { action: "ended"; fileId: string }
  | { action: "play" | "pause" | "seek"; position: number }
  | { action: "listen"; here: boolean }
  | { action: "stop" }
  | { action: "forget"; fileId: string };

type ChatState = {
  me: User;
  conversations: ConversationSummary[];
  loaded: boolean;
  connected: boolean;
  online: Set<string>;
  typing: Record<string, number>; // conversationId → expires at
  messages: Record<string, Message[] | undefined>;
  circle: Circle;
  circleIds: Set<string>;
  /** People I blocked. */
  blockedIds: Set<string>;
  circleLoaded: boolean;
  uploadError: string;
  duets: Record<string, Duet | null | undefined>;
  /** Songs and videos played in each chat's Duet, newest first. */
  duetLibrary: Record<string, DuetMedia[] | undefined>;
  /** Each Duet's live chat (opened on this phone); not saved, gone when the Duet ends. */
  duetChat: Record<string, DuetComment[] | undefined>;
  /** Group Duet rooms I'm in. */
  rooms: DuetRoom[];
  roomsLoaded: boolean;
  createRoom: (name: string, members: string[]) => Promise<DuetRoom>;
  addToRoom: (roomId: string, members: string[]) => Promise<void>;
  renameRoom: (roomId: string, name: string) => Promise<void>;
  leaveRoom: (roomId: string) => Promise<void>;

  loadMessages: (conversationId: string) => Promise<void>;
  send: (conversationId: string, text: string, replyTo?: Message | null) => void;
  sendSticker: (conversationId: string, sticker: Sticker, replyTo?: Message | null) => void;
  /** Send a file that's already uploaded (from My files): no upload, same bytes. */
  sendExisting: (conversationId: string, file: FileMeta, caption?: string, replyTo?: Message | null) => void;
  sendFile: (
    conversationId: string,
    file: File,
    caption?: string,
    extra?: Pick<FileMeta, "duration" | "waveform">,
    replyTo?: Message | null,
    viewOnce?: boolean,
  ) => Promise<void>;
  /** Change the text of one of my messages. Rejects with the server's reason. */
  editMessage: (message: Message, text: string) => Promise<void>;
  /** Delete for me (hide it) or for everyone (my own, within 48 h). Rejects with the server's reason. */
  deleteMessage: (message: Message, scope: "me" | "everyone") => Promise<void>;
  retry: (message: Message) => void;
  clearUploadError: () => void;
  markRead: (conversationId: string) => void;
  notifyTyping: (conversationId: string) => void;
  openChatWith: (userId: string) => Promise<string>;
  addToCircle: (userId: string) => Promise<void>;
  removeFromCircle: (userId: string) => Promise<void>;
  blockUser: (userId: string) => Promise<void>;
  /** Mute a chat for me: until a time (ms), -1 always, 0 unmute. */
  muteChat: (conversationId: string, until: number) => Promise<void>;
  /** Disappearing messages for everyone in the chat (seconds; 0 off). */
  setDisappearing: (conversationId: string, secs: number) => Promise<void>;
  unblockUser: (userId: string) => Promise<void>;
  setActive: (conversationId: string | null) => void;
  loadDuet: (conversationId: string) => Promise<void>;
  duetAction: (conversationId: string, body: DuetAction) => Promise<void>;
  /** Say something in the Duet's live chat (sealed in encrypted chats). */
  sendDuetComment: (conversationId: string, text: string, replyTo?: string | null) => Promise<void>;
  /** Best estimate of the server clock, in ms. */
  serverNow: () => number;
  updateProfile: (patch: { name?: string; username?: string }) => Promise<void>;
  uploadAvatar: (jpeg: Blob) => Promise<void>;
  removeAvatar: () => Promise<void>;
  logout: () => Promise<void>;
};

/** A request the server answered with an error (has the HTTP status). */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (res.status === 401) {
    // Full reload: the session is gone, so drop all in-memory chat state.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/api/auth/logout");
    throw new Error("Signed out");
  }
  if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error ?? `Request failed (${res.status})`, res.status);
  return res.status === 204 ? (undefined as T) : res.json();
}

const sortConversations = (list: ConversationSummary[]) => [...list].sort((a, b) => b.lastMessageAt - a.lastMessageAt);

/** Insert or replace a message, keeping the thread ordered. */
function upsertMessage(list: Message[], msg: Message) {
  const i = list.findIndex((m) => m.id === msg.id);
  if (i >= 0) {
    const next = list.slice();
    // Keep showing the local preview of something I sent, so the image doesn't flash while it reloads.
    next[i] = list[i].localUrl && !msg.localUrl ? { ...msg, localUrl: list[i].localUrl } : msg;
    return next;
  }
  const next = [...list, msg];
  if (list.length && list[list.length - 1].createdAt > msg.createdAt) next.sort((a, b) => a.createdAt - b.createdAt);
  return next;
}

/* Bookkeeping that isn't rendered: one signed-in user per page (logout reloads the page). */
let activeChat: string | null = null;
const loadedThreads = new Set<string>();
const lastTypingSent: Record<string, number> = {};
/** Server clock offsets (server − local, ms) with the round trip they were measured over. */
let clockSamples: { offset: number; rtt: number }[] = [];
/** Files behind optimistic messages, kept until sent so a failed send can be retried. */
const uploads = new Map<string, { file: File; fileId?: string; sealed?: { blob: Blob; k: string; i: string } }>();

/** Everyone in a chat (me included), from what the store knows. */
export function membersOf(conversationId: string): string[] {
  const s = store.getState();
  const c = s.conversations.find((x) => x.id === conversationId);
  const room = s.rooms.find((r) => r.id === conversationId);
  const ids = c?.members?.map((u) => u.id) ?? room?.members.map((u) => u.id) ?? (c ? [c.other.id] : []);
  return [...new Set([s.me.id, ...ids])];
}

/** Other features (voice calls) can listen to the live event stream. */
const eventListeners = new Set<(event: ServerEvent) => void>();
export function onServerEvent(fn: (event: ServerEvent) => void) {
  eventListeners.add(fn);
  return () => void eventListeners.delete(fn);
}

const UNSET_ME: User = { id: "", username: "", name: "" };

/* ------------------------------------------------------------------ */
/* Nicknames: what I call people. Applied as people enter the store,   */
/* so every list, header and bubble shows them; `realName` keeps the   */
/* name they gave themselves.                                          */
/* ------------------------------------------------------------------ */

let nicknames: Record<string, string> = {};
const nicknameListeners = new Set<() => void>();

/** Someone as I see them: my nickname for them if I gave one. */
export function nick<T extends User>(u: T): T {
  const realName = u.realName ?? u.name;
  const n = nicknames[u.id];
  return { ...u, name: n || realName, realName };
}
const nickConv = (c: ConversationSummary): ConversationSummary => ({ ...c, other: nick(c.other), members: c.members?.map(nick) });
const nickRoom = (r: DuetRoom): DuetRoom => ({ ...r, members: r.members.map(nick) });

/** Other parts of the app (statuses) re-apply nicknames when they change. */
export function onNicknamesChanged(fn: () => void) {
  nicknameListeners.add(fn);
  return () => void nicknameListeners.delete(fn);
}
export const nicknameFor = (userId: string) => nicknames[userId] ?? "";

/* ------------------------------------------------------------------ */
/* Outbox: a message is never dropped because the network blinked.     */
/* ------------------------------------------------------------------ */

/**
 * Sends that failed for a passing reason (offline, server restarting, timeout) are retried
 * on their own: soon, then less often, and at once when the connection comes back.
 * Text and stickers are also saved on the phone, so closing the app doesn't lose them.
 */
const retryQueue = new Map<string, { msg: Message; tries: number; timer?: number }>();
const OUTBOX_KEY = "dechat:outbox";

/** The server said no for good (not in circle, too big, …): retrying won't help. */
const permanent = (err: unknown) =>
  err instanceof UploadError || (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429);

function saveOutbox(add?: Message, removeId?: string) {
  try {
    const list: Message[] = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]");
    const next = list.filter((m) => m.id !== removeId && m.id !== add?.id);
    if (add) next.push({ ...add, status: "sending", progress: undefined, localUrl: undefined });
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(next.slice(-200)));
  } catch {}
}

function loadOutbox(meId: string): Message[] {
  try {
    const list: Message[] = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]");
    return list.filter((m) => m.senderId === meId);
  } catch {
    return [];
  }
}

/** Retry everything waiting now (back online, reconnected, app reopened). */
let flushOutbox = () => {};
let restoreOutboxFn = () => {};

/**
 * All chat data lives here. Components subscribe to just what they show:
 *   const thread = useChatStore((s) => s.messages[id]);
 */
export const useChatStore = create<ChatState>()((set, get) => {
  const setThread = (conversationId: string, fn: (list: Message[]) => Message[]) =>
    set((s) => ({ messages: { ...s.messages, [conversationId]: fn(s.messages[conversationId] ?? []) } }));

  const patchMessage = (msg: Message, patch: Partial<Message>) =>
    setThread(msg.conversationId, (list) => list.map((m) => (m.id === msg.id ? { ...m, ...patch } : m)));

  const showInList = (msg: Message) =>
    set((s) => ({
      conversations: sortConversations(
        s.conversations.map((c) => (c.id === msg.conversationId ? { ...c, lastMessage: msg, lastMessageAt: msg.createdAt } : c)),
      ),
    }));

  const post = async (msg: Message) => {
    try {
      // Everyone here has set up encryption: seal it (stickers are just a public picture: not sealed).
      // Readable chats (an AI stand-in is on) and stickers aren't sealed.
      const plain = get().conversations.find((c) => c.id === msg.conversationId)?.plain;
      const targets = msg.sticker || plain ? null : await sealTargets(membersOf(msg.conversationId));
      let fileId: string | undefined;
      let fileKey: { n: string; k: string; i: string } | undefined;
      const pending = uploads.get(msg.id);
      if (pending) {
        if (targets && !pending.sealed && !pending.fileId) pending.sealed = await sealFile(pending.file);
        pending.fileId ??= (
          await uploadFile(msg.conversationId, pending.file, msg.file, (progress) => patchMessage(msg, { progress }), undefined, pending.sealed?.blob)
        ).id;
        fileId = pending.fileId;
        if (pending.sealed) fileKey = { n: pending.file.name, k: pending.sealed.k, i: pending.sealed.i };
      } else if (msg.file?.id) {
        fileId = msg.file.id; // a reused file: already on the server
        const known = msg.file.encrypted ? await keyForFile(msg.file) : null;
        if (known) fileKey = { n: msg.file.name, k: known.k, i: known.i };
      }
      const enc = targets
        ? await seal(
            targets,
            { t: msg.text, ...(fileKey ? { f: fileKey } : {}), ...(msg.replyTo ? { q: msg.replyTo.text } : {}) },
            previewText({ text: msg.text, file: msg.file, viewOnce: msg.viewOnce }),
          )
        : undefined;
      const { message: raw } = await api<{ message: Message }>(`/api/conversations/${msg.conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify(
          enc
            ? { id: msg.id, enc, fileId, replyTo: msg.replyTo?.id, viewOnce: msg.viewOnce || undefined }
            : { id: msg.id, text: msg.text, fileId, replyTo: msg.replyTo?.id, sticker: msg.sticker?.id, viewOnce: msg.viewOnce || undefined },
        ),
      });
      if (fileKey && fileId) void rememberFileKey(fileId, fileKey);
      // What I sent, as I wrote it (the server's copy is sealed).
      const message: Message = enc
        ? {
            ...raw,
            enc: null,
            sealed: true,
            text: msg.text,
            replyTo: msg.replyTo ?? raw.replyTo,
            file: raw.file ? { ...raw.file, name: fileKey?.n ?? raw.file.name, ...(fileKey ? { e2e: { k: fileKey.k, i: fileKey.i } } : {}) } : raw.file,
          }
        : raw;
      uploads.delete(msg.id);
      const queued = retryQueue.get(msg.id);
      if (queued?.timer) window.clearTimeout(queued.timer);
      retryQueue.delete(msg.id);
      saveOutbox(undefined, msg.id);
      setThread(msg.conversationId, (list) =>
        upsertMessage(
          list.filter((m) => m.id !== msg.id),
          { ...message, localUrl: msg.localUrl },
        ),
      );
    } catch (err) {
      // Someone's key changed since we looked: look again and try once more.
      if (err instanceof ApiError && err.status === 409 && !msg.retriedKeys) {
        membersOf(msg.conversationId).forEach(forgetKeysOf);
        return void post({ ...msg, retriedKeys: true });
      }
      if (permanent(err)) {
        if (err instanceof UploadError) set({ uploadError: err.message });
        retryQueue.delete(msg.id);
        saveOutbox(undefined, msg.id);
        patchMessage(msg, { status: "failed" });
        return;
      }
      // A passing problem: try again by itself. Shown as "sending" for the first few tries.
      const q = retryQueue.get(msg.id) ?? { msg, tries: 0 };
      q.msg = msg;
      q.tries += 1;
      if (q.timer) window.clearTimeout(q.timer);
      const wait = Math.min(30_000, 1500 * 2 ** (q.tries - 1));
      q.timer = window.setTimeout(() => {
        q.timer = undefined;
        void post(q.msg);
      }, wait);
      retryQueue.set(msg.id, q);
      if (q.tries >= 3) patchMessage(msg, { status: "failed" });
    }
  };

  flushOutbox = () => {
    for (const q of retryQueue.values()) {
      if (q.timer) window.clearTimeout(q.timer);
      q.timer = undefined;
      void post(q.msg);
    }
  };

  /** Put saved unsent messages back in their chats and send them. */
  const restoreOutbox = () => {
    for (const msg of loadOutbox(get().me.id)) {
      if (retryQueue.has(msg.id)) continue;
      setThread(msg.conversationId, (list) => (list.some((m) => m.id === msg.id) ? list : [...list, msg]));
      retryQueue.set(msg.id, { msg, tries: 0 });
      saveOutbox(msg);
      void post(msg);
    }
  };
  restoreOutboxFn = restoreOutbox;

  return {
    me: UNSET_ME,
    conversations: [],
    loaded: false,
    // Assume connected until a connection actually fails, so no banner flashes on first load.
    connected: true,
    online: new Set(),
    typing: {},
    messages: {},
    circle: { circle: [], incoming: [], outgoing: [], blocked: [] },
    circleIds: new Set(),
    blockedIds: new Set(),
    circleLoaded: false,
    uploadError: "",
    duets: {},
    duetLibrary: {},
    duetChat: {},
    rooms: [],
    roomsLoaded: false,

    createRoom: async (name, members) => {
      const { room } = await api<{ room: DuetRoom }>("/api/rooms", { method: "POST", body: JSON.stringify({ name, members }) });
      set((s) => ({ rooms: [nickRoom(room), ...s.rooms.filter((r) => r.id !== room.id)] }));
      refreshConversations().catch(() => {});
      return room;
    },
    addToRoom: async (roomId, members) => {
      const { room } = await api<{ room: DuetRoom }>(`/api/rooms/${roomId}`, { method: "PATCH", body: JSON.stringify({ add: members }) });
      set((s) => ({ rooms: s.rooms.map((r) => (r.id === room.id ? nickRoom(room) : r)) }));
    },
    renameRoom: async (roomId, name) => {
      const { room } = await api<{ room: DuetRoom }>(`/api/rooms/${roomId}`, { method: "PATCH", body: JSON.stringify({ name }) });
      set((s) => ({ rooms: s.rooms.map((r) => (r.id === room.id ? nickRoom(room) : r)) }));
    },
    leaveRoom: async (roomId) => {
      await api(`/api/rooms/${roomId}`, { method: "DELETE" });
      set((s) => ({ rooms: s.rooms.filter((r) => r.id !== roomId), conversations: s.conversations.filter((c) => c.id !== roomId) }));
    },

    loadMessages: async (conversationId) => {
      if (loadedThreads.has(conversationId)) return;
      await fetchThread(conversationId);
    },

    send: (conversationId, text, replyTo) => {
      const msg: Message = {
        id: uuid(),
        conversationId,
        senderId: get().me.id,
        text,
        createdAt: Date.now(),
        status: "sending",
        replyTo: quoteOf(replyTo),
      };
      setThread(conversationId, (list) => [...list, msg]);
      showInList(msg);
      lastTypingSent[conversationId] = 0;
      saveOutbox(msg);
      void post(msg);
    },

    sendSticker: (conversationId, sticker, replyTo) => {
      const msg: Message = {
        id: uuid(),
        conversationId,
        senderId: get().me.id,
        text: "",
        sticker,
        createdAt: Date.now(),
        status: "sending",
        replyTo: quoteOf(replyTo),
      };
      setThread(conversationId, (list) => [...list, msg]);
      showInList(msg);
      void post(msg);
    },

    deleteMessage: async (message, scope) => {
      const { conversationId, id } = message;
      const before = get().messages[conversationId];
      const lastBefore = get().conversations.find((c) => c.id === conversationId)?.lastMessage;
      // Optimistic: gone (for me) or the "deleted" line (for everyone) right away.
      if (scope === "me") setThread(conversationId, (list) => list.filter((m) => m.id !== id));
      else markDeleted(conversationId, id, Date.now());
      try {
        await api(`/api/conversations/${conversationId}/messages/${id}?for=${scope}`, { method: "DELETE" });
        if (scope === "me") refreshConversations().catch(() => {});
      } catch (e) {
        // Put it back as it was.
        if (before) set((s) => ({ messages: { ...s.messages, [conversationId]: before } }));
        if (lastBefore) set((s) => ({ conversations: s.conversations.map((c) => (c.id === conversationId ? { ...c, lastMessage: lastBefore } : c)) }));
        throw e;
      }
    },

    editMessage: async (message, text) => {
      const before = message.text;
      const apply = (m: Message) => {
        setThread(m.conversationId, (list) => applyEdit(list, m));
        set((s) => ({
          conversations: s.conversations.map((c) => (c.lastMessage?.id === m.id ? { ...c, lastMessage: { ...c.lastMessage, text: m.text } } : c)),
        }));
      };
      apply({ ...message, text, editedAt: Date.now() }); // optimistic
      try {
        const plain = get().conversations.find((c) => c.id === message.conversationId)?.plain;
        const targets = plain ? null : await sealTargets(membersOf(message.conversationId));
        let enc: string | undefined;
        if (targets) {
          const key = message.file?.encrypted ? await keyForFile(message.file) : null;
          enc = await seal(
            targets,
            {
              t: text,
              ...(key && message.file ? { f: { n: message.file.name, k: key.k, i: key.i } } : {}),
              ...(message.replyTo ? { q: message.replyTo.text } : {}),
            },
            previewText({ text, file: message.file }),
          );
        }
        const res = await api<{ message: Message }>(`/api/conversations/${message.conversationId}/messages/${message.id}`, {
          method: "PATCH",
          body: JSON.stringify(enc ? { enc } : { text }),
        });
        apply(await openOne(res.message));
      } catch (err) {
        apply({ ...message, text: before });
        throw err;
      }
    },

    sendFile: async (conversationId, file, caption = "", extra, replyTo, viewOnce = false) => {
      if (file.size > LIMITS.fileMax) return set({ uploadError: `“${file.name}” is over ${LIMITS.fileMax / 1024 / 1024} MB` });
      if (file.size === 0) return set({ uploadError: `“${file.name}” is empty` });
      const localUrl = URL.createObjectURL(file);
      const dims = extra?.duration ? {} : await measure(file, localUrl);
      const msg: Message = {
        id: uuid(),
        conversationId,
        senderId: get().me.id,
        text: caption,
        createdAt: Date.now(),
        status: "sending",
        progress: 0,
        localUrl,
        file: { id: "", name: file.name, type: file.type || "application/octet-stream", size: file.size, ...dims, ...extra },
        replyTo: quoteOf(replyTo),
        ...(viewOnce && /^(image|video)\//.test(file.type) ? { viewOnce: true, openedBy: [] } : {}),
      };
      uploads.set(msg.id, { file });
      setThread(conversationId, (list) => [...list, msg]);
      showInList(msg);
      void post(msg);
    },

    sendExisting: (conversationId, file, caption = "", replyTo) => {
      const msg: Message = {
        id: uuid(),
        conversationId,
        senderId: get().me.id,
        text: caption,
        createdAt: Date.now(),
        status: "sending",
        file,
        replyTo: quoteOf(replyTo),
      };
      setThread(conversationId, (list) => [...list, msg]);
      showInList(msg);
      void post(msg);
    },

    retry: (msg) => {
      const queued = retryQueue.get(msg.id);
      if (queued?.timer) window.clearTimeout(queued.timer);
      retryQueue.delete(msg.id);
      const again = { ...msg, status: "sending" as const, createdAt: Date.now(), progress: msg.file ? 0 : undefined };
      setThread(msg.conversationId, (list) => list.filter((m) => m.id !== msg.id).concat(again));
      void post(again);
    },

    clearUploadError: () => set({ uploadError: "" }),

    markRead: (conversationId) => {
      clearNotifications(conversationId);
      set((s) => ({ conversations: s.conversations.map((c) => (c.id === conversationId && c.unread ? { ...c, unread: 0 } : c)) }));
      api(`/api/conversations/${conversationId}/read`, { method: "POST" }).catch(() => {});
    },

    notifyTyping: (conversationId) => {
      const now = Date.now();
      if (now - (lastTypingSent[conversationId] ?? 0) < 2500) return;
      lastTypingSent[conversationId] = now;
      api(`/api/conversations/${conversationId}/typing`, { method: "POST" }).catch(() => {});
    },

    openChatWith: async (userId) => {
      const { conversation } = await api<{ conversation: ConversationSummary }>("/api/conversations", {
        method: "POST",
        body: JSON.stringify({ userId }),
      });
      set((s) => ({
        conversations: s.conversations.some((c) => c.id === conversation.id) ? s.conversations : sortConversations([...s.conversations, nickConv(conversation)]),
      }));
      return conversation.id;
    },

    addToCircle: async (userId) => {
      await api("/api/circle", { method: "POST", body: JSON.stringify({ userId }) });
      await refreshCircle();
    },

    removeFromCircle: async (userId) => {
      await api("/api/circle", { method: "DELETE", body: JSON.stringify({ userId }) });
      await refreshCircle();
    },

    muteChat: async (conversationId, until) => {
      const { conversation } = await api<{ conversation: ConversationSummary }>(`/api/conversations/${conversationId}`, {
        method: "PATCH",
        body: JSON.stringify({ muteUntil: until }),
      });
      if (conversation) replaceConversation(conversation);
    },

    setDisappearing: async (conversationId, secs) => {
      const { conversation } = await api<{ conversation: ConversationSummary }>(`/api/conversations/${conversationId}`, {
        method: "PATCH",
        body: JSON.stringify({ disappearSecs: secs }),
      });
      if (conversation) replaceConversation(conversation);
    },

    blockUser: async (userId) => {
      setCircle(await api<Circle>("/api/blocks", { method: "POST", body: JSON.stringify({ userId }) }));
      store.setState((x) => {
        const online = new Set(x.online);
        online.delete(userId);
        return { online };
      });
    },

    unblockUser: async (userId) => {
      setCircle(await api<Circle>("/api/blocks", { method: "DELETE", body: JSON.stringify({ userId }) }));
    },

    setActive: (conversationId) => {
      activeChat = conversationId;
      if (conversationId) get().markRead(conversationId);
    },

    loadDuet: async (conversationId) => {
      const t0 = Date.now();
      const res = await api<{ duet: Duet | null; library: DuetMedia[]; comments?: DuetComment[]; serverNow: number }>(`/api/conversations/${conversationId}/duet`);
      noteServerTime(res.serverNow, t0, Date.now());
      applyDuet(conversationId, res.duet);
      set((s) => ({ duetLibrary: { ...s.duetLibrary, [conversationId]: res.library } }));
      const opened = await Promise.all((res.comments ?? []).map((c) => openComment(conversationId, c)));
      set((s) => ({ duetChat: { ...s.duetChat, [conversationId]: opened } }));
    },

    sendDuetComment: async (conversationId, text, replyTo) => {
      const t = text.trim().slice(0, 500);
      if (!t) return;
      const plain = get().conversations.find((c) => c.id === conversationId)?.plain;
      const targets = plain ? null : await sealTargets(membersOf(conversationId));
      const body = targets
        ? { action: "comment" as const, enc: await seal(targets, { t }, "Duet comment"), replyTo: replyTo ?? null }
        : { action: "comment" as const, text: t, replyTo: replyTo ?? null };
      await api(`/api/conversations/${conversationId}/duet`, { method: "POST", body: JSON.stringify(body) });
    },

    duetAction: async (conversationId, body) => {
      if (body.action === "forget") {
        // Optimistic: the row disappears at once; the server sends back the list as it is now.
        set((s) => ({
          duetLibrary: { ...s.duetLibrary, [conversationId]: s.duetLibrary[conversationId]?.filter((m) => m.fileId !== body.fileId) },
        }));
        try {
          const res = await api<{ library: DuetMedia[] }>(`/api/conversations/${conversationId}/duet`, {
            method: "POST",
            body: JSON.stringify(body),
          });
          set((s) => ({ duetLibrary: { ...s.duetLibrary, [conversationId]: res.library } }));
        } catch (e) {
          get().loadDuet(conversationId).catch(() => {});
          throw e;
        }
        return;
      }
      if (body.action === "play" || body.action === "pause" || body.action === "seek") {
        // Optimistic: move my player right away; the server's echo confirms it.
        const position = body.position;
        const playing = body.action === "seek" ? undefined : body.action === "play";
        set((s) => {
          const cur = s.duets[conversationId];
          if (!cur) return {};
          return {
            duets: {
              ...s.duets,
              [conversationId]: { ...cur, position, playing: playing ?? cur.playing, updatedAt: get().serverNow(), by: s.me.id },
            },
          };
        });
      }
      if (body.action === "move" || body.action === "unqueue") {
        // Optimistic: the list settles under the finger instead of snapping back.
        set((s) => {
          const cur = s.duets[conversationId];
          if (!cur) return {};
          const queue = cur.queue.filter((q) => q.id !== body.itemId);
          const item = cur.queue.find((q) => q.id === body.itemId);
          if (body.action === "move" && item) queue.splice(Math.max(0, Math.min(body.to, queue.length)), 0, item);
          return { duets: { ...s.duets, [conversationId]: { ...cur, queue } } };
        });
      }
      const t0 = Date.now();
      const res = await api<{ duet: Duet | null; serverNow: number }>(`/api/conversations/${conversationId}/duet`, {
        method: "POST",
        body: JSON.stringify(body),
        keepalive: body.action === "listen" && !body.here,
      });
      noteServerTime(res.serverNow, t0, Date.now());
      applyDuet(conversationId, res.duet);
    },

    serverNow: () => Date.now() + clockOffset,

    updateProfile: async (patch) => {
      const { user } = await api<{ user: User }>("/api/me", { method: "PATCH", body: JSON.stringify(patch) });
      set({ me: user });
    },

    uploadAvatar: async (jpeg) => {
      const { user } = await api<{ user: User }>("/api/me/avatar", {
        method: "PUT",
        body: jpeg,
        headers: { "Content-Type": "image/jpeg" },
      });
      set({ me: user });
    },

    removeAvatar: async () => {
      const { user } = await api<{ user: User }>("/api/me/avatar", { method: "DELETE" });
      set({ me: user });
    },

    logout: async () => {
      await disablePush(); // this device stops getting this account's notifications
      await signOutKeys(); // this device forgets the encryption key (the PIN brings it back)
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      // Full reload so no previous user's chats stay in memory.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/login");
    },
  };
});

/* Internal helpers (use the store directly; no React). */

const store = useChatStore;

let clockOffset = 0;

/**
 * Learn the server clock. With a request's start/end time the server stamp sits mid-way
 * through the round trip; the sample with the shortest round trip is the most accurate.
 * Pushed events (no round trip) only seed the estimate until a measured one arrives.
 */
/** The quote a reply carries, from the message it answers. */
const quoteOf = (m?: Message | null): ReplyQuote | null =>
  !m
    ? null
    : m.viewOnce
      ? { id: m.id, senderId: m.senderId, text: m.file?.type.startsWith("video/") ? "① Video" : "① Photo", fileType: null }
      : { id: m.id, senderId: m.senderId, text: m.text.slice(0, 200), fileType: m.file?.type ?? null };

/** Put an edited message in the thread, and refresh quotes of it in replies. */
/** A message deleted for everyone: its content goes, a "deleted" line stays (replies quoting it say so too). */
function tombstone(list: Message[], id: string, at: number) {
  return list.map((x) =>
    x.id === id
      ? { ...x, text: "", enc: null, file: null, sticker: null, replyTo: null, viewOnce: false, openedBy: undefined, sealed: false, locked: false, editedAt: null, expiresAt: null, deletedAt: at }
      : x.replyTo?.id === id
        ? { ...x, replyTo: { ...x.replyTo, text: DELETED_TEXT, fileType: null } }
        : x,
  );
}

function markDeleted(conversationId: string, id: string, at: number) {
  store.setState((x) => ({
    messages: x.messages[conversationId] ? { ...x.messages, [conversationId]: tombstone(x.messages[conversationId]!, id, at) } : x.messages,
    conversations: x.conversations.map((c) =>
      c.id === conversationId && c.lastMessage?.id === id ? { ...c, lastMessage: { ...c.lastMessage, text: "", enc: null, file: null, sticker: null, deletedAt: at } } : c,
    ),
  }));
}

function applyEdit(list: Message[], m: Message) {
  return list.map((x) =>
    x.id === m.id
      ? {
          ...x,
          text: m.text,
          editedAt: m.editedAt,
          openedBy: m.openedBy ?? x.openedBy,
          ...(m.sealed ? { sealed: true, locked: m.locked, file: m.file ?? x.file, replyTo: m.replyTo ?? x.replyTo } : {}),
        }
      : x.replyTo?.id === m.id && !m.viewOnce
        ? { ...x, replyTo: { ...x.replyTo, text: m.text.slice(0, 200) } }
        : x,
  );
}

function noteServerTime(serverNow: number, sentAt?: number, receivedAt?: number) {
  if (sentAt == null || receivedAt == null) {
    if (!clockSamples.length) clockOffset = serverNow - Date.now();
    return;
  }
  clockSamples = [...clockSamples.slice(-11), { offset: serverNow - (sentAt + receivedAt) / 2, rtt: receivedAt - sentAt }];
  const best = clockSamples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
  // Move gently so a single odd sample can't make players jump.
  clockOffset = Math.abs(best.offset - clockOffset) > 1000 || clockSamples.length === 1 ? best.offset : clockOffset * 0.5 + best.offset * 0.5;
}

/** A live-chat comment as this phone shows it: sealed ones opened (unreadable ones say so). */
async function openComment(conversationId: string, c: DuetComment): Promise<DuetComment> {
  if (!c.enc) return c;
  const m = await openOne({ id: `dc-${c.id}`, conversationId, senderId: c.userId, text: "", enc: c.enc, createdAt: c.at, file: null } as Message);
  return { ...c, enc: null, text: m.locked ? "🔒 Can't open this comment on this device" : m.text };
}

function applyDuet(conversationId: string, duet: Duet | null) {
  // The Duet ended: its live chat goes with it.
  if (duet === null) store.setState((s) => (s.duetChat[conversationId] ? { duetChat: { ...s.duetChat, [conversationId]: undefined } } : {}));
  store.setState((s) => {
    const cur = s.duets[conversationId];
    // Ignore an update older than what we already show (e.g. our own optimistic change).
    if (cur && duet && duet.rev < cur.rev && duet.updatedAt < cur.updatedAt) return {};
    return { duets: { ...s.duets, [conversationId]: duet } };
  });
}

function setCircle(raw: Circle) {
  const blocked = (raw.blocked ?? []).map(nick);
  const circle = { circle: raw.circle.map(nick), incoming: raw.incoming.map(nick), outgoing: raw.outgoing.map(nick), blocked };
  store.setState({
    circle,
    circleIds: new Set(circle.circle.map((u) => u.id)),
    blockedIds: new Set(blocked.map((u) => u.id)),
    circleLoaded: true,
  });
}

/** Re-apply nicknames to everyone already on screen. */
function applyNicknames() {
  const s = store.getState();
  store.setState({ conversations: s.conversations.map(nickConv), rooms: s.rooms.map(nickRoom) });
  setCircle(s.circle);
  nicknameListeners.forEach((fn) => fn());
}

async function loadNicknames() {
  nicknames = (await api<{ nicknames: Record<string, string> }>("/api/nicknames")).nicknames;
  applyNicknames();
}

/** Call someone by a name only I see (empty = their own name again). */
export async function setNickname(userId: string, nickname: string) {
  await api("/api/nicknames", { method: "PUT", body: JSON.stringify({ userId, nickname }) });
  const next = { ...nicknames };
  if (nickname.trim()) next[userId] = nickname.replace(/\s+/g, " ").trim().slice(0, LIMITS.nameMax);
  else delete next[userId];
  nicknames = next;
  applyNicknames();
}

async function refreshCircle() {
  setCircle(await api<Circle>("/api/circle"));
}

/** Every live Duet in my chats (the chat list and banners need them, not just the open chat). */
async function refreshDuets() {
  const res = await api<{ duets: Record<string, Duet>; serverNow: number }>("/api/duets");
  noteServerTime(res.serverNow);
  store.setState((s) => {
    const next = { ...s.duets };
    // Chats with no Duet any more: clear them; the rest take the fresh state.
    for (const id of Object.keys(next)) if (!res.duets[id]) next[id] = null;
    return { duets: next };
  });
  Object.entries(res.duets).forEach(([id, d]) => applyDuet(id, d));
}

async function refreshRooms() {
  const { rooms } = await api<{ rooms: DuetRoom[] }>("/api/rooms");
  store.setState({ rooms: rooms.map(nickRoom), roomsLoaded: true });
}

/**
 * Seal my own old, readable messages (and re-upload their files encrypted) in every chat where
 * everyone has set up encryption. Runs in the background, a batch at a time; safe to run again.
 */
let sealingHistory = false;
const SEALED_KEY = (userId: string) => `dechat:sealed:${userId}`;
/** Chats with nothing left to seal, and when we last looked (so it doesn't run on every open). */
function sealedState(userId: string): { at: number; done: string[] } {
  try {
    return JSON.parse(localStorage.getItem(SEALED_KEY(userId)) ?? "") as { at: number; done: string[] };
  } catch {
    return { at: 0, done: [] };
  }
}
async function sealMyHistory(force = false) {
  if (sealingHistory || useSecure.getState().status !== "ready") return;
  const me = store.getState().me.id;
  const state = sealedState(me);
  // Once a day is plenty; sooner when something changed (unlocked here, someone set up keys).
  if (!force && Date.now() - state.at < 86_400_000) return;
  sealingHistory = true;
  const done = new Set(force ? [] : state.done);
  let clean = true;
  try {
    for (const c of store.getState().conversations) {
      if (done.has(c.id) || c.plain) continue;
      for (let round = 0; round < 50; round++) {
        const { messages, ready } = await api<{ messages: Message[]; ready: boolean }>(`/api/conversations/${c.id}/seal`);
        if (!ready) break;
        if (!messages.length) {
          done.add(c.id);
          break;
        }
        const targets = await sealTargets(membersOf(c.id));
        if (!targets) break;
        const items: { id: string; enc: string; fileId?: string }[] = [];
        for (const raw of messages) {
          // Sealed already (only its file is left): open it to seal it again with the file's key.
          const m = raw.enc ? await openOne(raw) : raw;
          if (m.locked) continue;
          let fileKey: { n: string; k: string; i: string } | undefined;
          let fileId: string | undefined;
          // (View once: just the caption; its photo is deleted once opened, and isn't mine to fetch.)
          if (m.file && !m.file.encrypted && !m.viewOnce) {
            // Through the server (?proxy): a redirect to R2 can't be read by fetch().
            const res = await fetch(`/api/files/${m.file.id}?proxy`).catch(() => null);
            if (res?.ok) {
              const plain = new File([await res.blob()], m.file.name, { type: m.file.type });
              const sealed = await sealFile(plain);
              fileId = (await uploadFile(c.id, plain, m.file, () => {}, undefined, sealed.blob)).id;
              fileKey = { n: m.file.name, k: sealed.k, i: sealed.i };
              void rememberFileKey(fileId, fileKey);
            }
          }
          const enc = await seal(
            targets,
            { t: m.text, ...(fileKey ? { f: fileKey } : {}), ...(m.replyTo ? { q: m.replyTo.text } : {}) },
            previewText(m),
          );
          items.push({ id: m.id, enc, ...(fileId ? { fileId } : {}) });
        }
        await api(`/api/conversations/${c.id}/seal`, { method: "POST", body: JSON.stringify({ items }) });
        // Nothing changed this round (files that can't be fetched): don't ask for the same ones forever.
        if (messages.length < 100 || !items.some((it) => it.fileId || !messages.find((x) => x.id === it.id)?.enc)) break;
      }
    }
  } catch (e) {
    clean = false;
    console.warn("[e2e] sealing old messages paused:", e);
  } finally {
    sealingHistory = false;
    try {
      localStorage.setItem(SEALED_KEY(me), JSON.stringify({ at: clean ? Date.now() : state.at, done: [...done] }));
    } catch {}
  }
}

/**
 * Teach my AI stand-in how I text: gather my own recent messages from my latest chats (this
 * device can read them; other people's messages are left out) and send them to be studied.
 */
export async function learnMyStyle() {
  const me = store.getState().me.id;
  const chats = [...store.getState().conversations].sort((a, b) => b.lastMessageAt - a.lastMessageAt).slice(0, 15);
  const mine: Message[] = [];
  for (const c of chats) {
    const { messages } = await api<{ messages: Message[] }>(`/api/conversations/${c.id}/messages`);
    for (const m of await openAll(messages)) {
      if (m.senderId !== me || m.byAi || m.locked || m.viewOnce || !m.text.trim()) continue;
      if (m.text.startsWith("📞 ") || m.text.startsWith("⏱️ ") || m.text.startsWith("↩︎ Status")) continue;
      mine.push(m);
    }
  }
  const samples = mine.sort((a, b) => a.createdAt - b.createdAt).slice(-400).map((m) => m.text);
  const { style } = await api<{ style: { learnedAt: number; sampleCount: number; guide: string } }>("/api/me/style", {
    method: "POST",
    body: JSON.stringify({ samples }),
  });
  return style;
}

/**
 * Give my stand-in this chat's earlier history to look things up in: my phone decrypts the
 * last 500 messages (the server can't) and shares them, only while the stand-in is on here.
 */
export async function shareChatHistory(conversationId: string) {
  const me = store.getState().me.id;
  const { messages } = await api<{ messages: Message[] }>(`/api/conversations/${conversationId}/messages`);
  const history = (await openAll(messages))
    .filter((m) => !m.locked && !m.viewOnce && (m.text.trim() || m.file))
    .map((m) => ({ me: m.senderId === me, t: m.text.trim() || `[${m.file?.type.split("/")[0] ?? "file"}]`, at: m.createdAt }))
    .slice(-500);
  await api(`/api/conversations/${conversationId}/standin`, { method: "PUT", body: JSON.stringify({ history }) });
}

/** While my stand-in is on somewhere, keep its picture of my style fresh (re-learn weekly). */
let styleChecked = false;
async function refreshStyleIfDue() {
  if (styleChecked) return;
  const s = store.getState();
  if (!s.conversations.some((c) => c.standin)) return; // not the stand-in owner
  styleChecked = true;
  // Chats it covers that it can't look back through yet: share them (my phone decrypts).
  const mine = await api<{ needHistory: string[] }>("/api/me/standin").catch(() => null);
  for (const id of mine?.needHistory ?? []) await shareChatHistory(id).catch(() => {});
  if (!s.conversations.some((c) => c.standin?.on)) return;
  const { style } = await api<{ style: { learnedAt: number } | null }>("/api/me/style");
  if (!style || Date.now() - style.learnedAt > 7 * 86_400_000) {
    await learnMyStyle();
    // And refresh what it can look back through in each chat it's covering.
    for (const c of s.conversations.filter((x) => x.standin?.on)) await shareChatHistory(c.id).catch(() => {});
  }
}

/** Put a fresh copy of one chat in the list (settings changed). */
async function replaceConversation(raw: ConversationSummary) {
  const c = nickConv(raw.lastMessage?.enc ? { ...raw, lastMessage: await openOne(raw.lastMessage) } : raw);
  store.setState((s) => ({ conversations: sortConversations([...s.conversations.filter((x) => x.id !== c.id), c]) }));
}

async function refreshConversations() {
  const { conversations: raw } = await api<{ conversations: ConversationSummary[] }>("/api/conversations");
  const conversations = await Promise.all(
    raw.map(async (c) => nickConv(c.lastMessage?.enc ? { ...c, lastMessage: await openOne(c.lastMessage) } : c)),
  );
  // The chat on screen is read, even if this list was fetched a moment before the "read" landed
  // (e.g. the app was just opened from a notification).
  const open = activeChat && document.visibilityState === "visible" ? activeChat : null;
  const stale = open ? conversations.find((c) => c.id === open && c.unread) : undefined;
  store.setState({
    conversations: sortConversations(stale ? conversations.map((c) => (c.id === open ? { ...c, unread: 0 } : c)) : conversations),
    loaded: true,
  });
  if (stale) store.getState().markRead(stale.id);
  // This device now has everything in the list: senders get ✓✓.
  reportDelivered();
}

/** Tell the server this device received messages (one chat, or all), batched a moment. */
const deliverQueue = new Set<string>();
let deliverAll = false;
let deliverTimer: number | undefined;
function reportDelivered(conversationId?: string) {
  if (conversationId) deliverQueue.add(conversationId);
  else deliverAll = true;
  window.clearTimeout(deliverTimer);
  deliverTimer = window.setTimeout(() => {
    const ids = deliverAll ? [undefined] : [...deliverQueue];
    deliverQueue.clear();
    deliverAll = false;
    for (const id of ids) api("/api/delivered", { method: "POST", body: JSON.stringify(id ? { conversationId: id } : {}) }).catch(() => {});
  }, 400);
}

async function fetchThread(conversationId: string) {
  const { messages: raw } = await api<{ messages: Message[] }>(`/api/conversations/${conversationId}/messages`);
  const messages = await openAll(raw);
  loadedThreads.add(conversationId);
  // Keep any in-flight optimistic messages the server doesn't know about yet.
  store.setState((s) => {
    const pending = (s.messages[conversationId] ?? []).filter((m) => m.status && !messages.some((x) => x.id === m.id));
    return { messages: { ...s.messages, [conversationId]: [...messages, ...pending] } };
  });
}

let firstHello = true;

/** Apply one live event to the store. */
function handleEvent(event: ServerEvent) {
  // Sealed messages are opened first (async), then handled like any other.
  if ((event.type === "message" || event.type === "messageEdited") && event.message.enc) {
    void openOne(event.message).then((message) => handleEvent({ ...event, message }));
    return;
  }
  if (event.type === "keys") {
    // Someone set up (or reset) encryption: their key is new, and more of my chats may now be sealable.
    forgetKeysOf(event.userId);
    setTimeout(() => void sealMyHistory(true), 5000);
    return;
  }
  const s = store.getState();
  const me = s.me;
  switch (event.type) {
    case "hello": {
      store.setState({ connected: true, online: new Set(event.online) });
      if (!firstHello) {
        // Reconnected: catch up on anything missed while offline.
        loadNicknames().catch(() => {});
        refreshConversations().catch(() => {});
        refreshCircle().catch(() => {});
        refreshRooms().catch(() => {});
        loadedThreads.forEach((id) => fetchThread(id).catch(() => {}));
        refreshDuets().catch(() => {});
      }
      firstHello = false;
      // Connected again: anything waiting in the outbox goes now.
      flushOutbox();
      break;
    }
    case "presence": {
      const online = new Set(s.online);
      if (event.online) online.add(event.userId);
      else online.delete(event.userId);
      store.setState({ online });
      break;
    }
    case "messageEdited": {
      const m = event.message;
      if (loadedThreads.has(m.conversationId)) {
        store.setState((x) => ({ messages: { ...x.messages, [m.conversationId]: applyEdit(x.messages[m.conversationId] ?? [], m) } }));
      }
      store.setState((x) => ({
        conversations: x.conversations.map((c) =>
          c.lastMessage?.id === m.id ? { ...c, lastMessage: { ...c.lastMessage, text: m.text, sealed: m.sealed, locked: m.locked } } : c,
        ),
      }));
      break;
    }
    case "message": {
      const msg = event.message;
      const fromOther = msg.senderId !== me.id;
      const viewing = activeChat === msg.conversationId && document.visibilityState === "visible";
      if (loadedThreads.has(msg.conversationId)) {
        store.setState((x) => ({ messages: { ...x.messages, [msg.conversationId]: upsertMessage(x.messages[msg.conversationId] ?? [], msg) } }));
      }
      if (fromOther) {
        store.setState((x) => ({ typing: { ...x.typing, [msg.conversationId]: 0 } }));
        reportDelivered(msg.conversationId);
      }

      if (!s.conversations.some((c) => c.id === msg.conversationId)) {
        // A brand-new chat someone started with us.
        api<{ conversation: ConversationSummary }>(`/api/conversations/${msg.conversationId}`)
          .then(({ conversation }) =>
            store.setState((x) => ({
              conversations: sortConversations([...x.conversations.filter((c) => c.id !== conversation.id), nickConv(conversation)]),
            })),
          )
          .catch(() => {});
      } else {
        store.setState((x) => ({
          conversations: sortConversations(
            x.conversations.map((c) =>
              c.id === msg.conversationId
                ? { ...c, lastMessage: msg, lastMessageAt: msg.createdAt, unread: fromOther && !viewing ? c.unread + 1 : c.unread }
                : c,
            ),
          ),
        }));
      }
      if (fromOther && viewing) s.markRead(msg.conversationId);
      break;
    }
    case "circle":
      refreshCircle().catch(() => {});
      break;
    case "messageDeleted": {
      markDeleted(event.conversationId, event.id, event.at);
      break;
    }
    case "messagesGone": {
      const gone = new Set(event.ids);
      store.setState((x) => ({
        messages: x.messages[event.conversationId]
          ? { ...x.messages, [event.conversationId]: x.messages[event.conversationId]!.filter((m) => !gone.has(m.id)) }
          : x.messages,
      }));
      refreshConversations().catch(() => {});
      break;
    }
    case "chatSettings":
      api<{ conversation: ConversationSummary }>(`/api/conversations/${event.conversationId}`)
        .then(({ conversation }) => replaceConversation(conversation))
        .catch(() => {});
      break;
    case "nicknames":
      loadNicknames().catch(() => {});
      break;
    case "rooms":
      // A group was created, renamed, or its people changed: its row in the chat list too.
      refreshRooms().catch(() => {});
      refreshConversations().catch(() => {});
      break;
    case "user": {
      // Someone (maybe me, on another device) changed their name, username or photo.
      if (event.user.id === me.id) {
        store.setState({ me: event.user });
        break;
      }
      const u = nick(event.user);
      const swap = (list: User[]) => list.map((x) => (x.id === u.id ? u : x));
      store.setState((x) => ({
        conversations: x.conversations.map((c) =>
          c.members ? { ...c, members: swap(c.members) } : c.other.id === u.id ? { ...c, other: u } : c,
        ),
        rooms: x.rooms.map((r) => ({ ...r, members: swap(r.members) })),
      }));
      setCircle({
        circle: swap(s.circle.circle),
        incoming: swap(s.circle.incoming),
        outgoing: swap(s.circle.outgoing),
        blocked: swap(s.circle.blocked ?? []),
      });
      break;
    }
    case "duet":
      noteServerTime(event.serverNow);
      applyDuet(event.conversationId, event.duet);
      break;
    case "duetComment": {
      const { conversationId, comment } = event;
      void openComment(conversationId, comment).then((c) =>
        store.setState((x) => {
          const list = x.duetChat[conversationId] ?? [];
          if (list.some((y) => y.id === c.id)) return {};
          return { duetChat: { ...x.duetChat, [conversationId]: [...list, c].slice(-200) } };
        }),
      );
      break;
    }
    case "duetLibrary":
      if (s.duetLibrary[event.conversationId]) s.loadDuet(event.conversationId).catch(() => {});
      break;
    case "typing":
      store.setState((x) => ({ typing: { ...x.typing, [event.conversationId]: Date.now() + 3500 } }));
      break;
    case "read":
    case "delivered": {
      const c = s.conversations.find((x) => x.id === event.conversationId);
      if (event.userId === me.id) {
        if (event.type === "read") store.setState((x) => ({ conversations: x.conversations.map((y) => (y.id === event.conversationId ? { ...y, unread: 0 } : y)) }));
      } else if (c?.kind === "group") {
        // Groups: ticks need everyone, so ask for the chat's combined marks again.
        api<{ conversation: ConversationSummary }>(`/api/conversations/${event.conversationId}`)
          .then(({ conversation }) =>
            store.setState((x) => ({
              conversations: x.conversations.map((y) =>
                y.id === conversation.id ? { ...y, otherLastReadAt: conversation.otherLastReadAt, otherDeliveredAt: conversation.otherDeliveredAt } : y,
              ),
            })),
          )
          .catch(() => {});
      } else {
        store.setState((x) => ({
          conversations: x.conversations.map((y) =>
            y.id !== event.conversationId
              ? y
              : {
                  ...y,
                  otherDeliveredAt: Math.max(y.otherDeliveredAt ?? 0, event.at),
                  ...(event.type === "read" ? { otherLastReadAt: Math.max(y.otherLastReadAt, event.at) } : {}),
                },
          ),
        }));
      }
      // Read on another device: its notifications go away here too.
      if (event.type === "read" && event.userId === me.id) clearNotifications(event.conversationId);
      break;
    }
  }
  eventListeners.forEach((fn) => fn(event));
}

/**
 * Seeds the store with the signed-in user and keeps it live:
 * SSE stream first; long-polling if the stream is buffered or blocked.
 */
export function ChatProvider({ me, children }: { me: User; children: React.ReactNode }) {
  // Seed synchronously so children can read `me` on their very first render.
  useState(() => {
    if (store.getState().me.id !== me.id) store.setState({ me });
    return null;
  });

  // End-to-end encryption: where this device stands; once it gets its key, re-open what showed as locked.
  useEffect(() => {
    // Not right at start-up: let the chats load first.
    void initSecure(me.id).then(() => {
      setTimeout(() => void sealMyHistory(), 20_000);
      setTimeout(() => void refreshStyleIfDue().catch(() => {}), 12_000);
    });
    return onSecureReady(() => {
      refreshConversations()
        .then(() => {
          setTimeout(() => void sealMyHistory(true), 3000);
          setTimeout(() => void refreshStyleIfDue().catch(() => {}), 30_000);
        })
        .catch(() => {});
      loadedThreads.forEach((id) => fetchThread(id).catch(() => {}));
    });
  }, [me.id]);

  // Live updates: one stream (or long-poll fallback), reopened whenever it drops.
  useEffect(() => {
    refreshConversations().catch(() => {});
    refreshCircle().catch(() => {});
    refreshRooms().catch(() => {});
    refreshDuets().catch(() => {});
    loadNicknames().catch(() => {});
    restoreOutboxFn();
    firstHello = true;
    let stopped = false;
    let polling = false;
    let gotStreamData = false;
    let lastData = Date.now();
    let hiddenAt = 0;
    let es: EventSource | null = null;
    let reopenTimer = 0;
    let attempts = 0;
    let pollAbort = new AbortController();

    /**
     * Long-poll fallback (for networks that buffer the stream). Each wait is cut off after
     * 40 s, so a request a sleeping phone left hanging can't stall updates forever.
     */
    const startPolling = async () => {
      polling = true;
      let cursor = 0;
      while (!stopped) {
        const ctrl = pollAbort;
        const timeout = window.setTimeout(() => ctrl.abort(), 40_000);
        try {
          const res = await fetch(`/api/poll?cursor=${cursor}`, { signal: ctrl.signal, cache: "no-store" });
          if (res.status === 401) {
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination
            window.location.assign("/api/auth/logout");
            return;
          }
          if (!res.ok) throw new Error(String(res.status));
          const data: { cursor: number; events: ServerEvent[] } = await res.json();
          cursor = data.cursor;
          lastData = Date.now();
          store.setState({ connected: true });
          data.events.forEach(handleEvent);
        } catch {
          if (stopped) return;
          if (ctrl.signal.aborted) pollAbort = new AbortController();
          store.setState({ connected: false });
          await new Promise((r) => setTimeout(r, 2000));
        } finally {
          window.clearTimeout(timeout);
        }
      }
    };

    /**
     * The live stream. The browser only retries a dropped stream by itself in some cases
     * (a 502 while the server restarts ends it for good), so we reopen it ourselves, and
     * also when it has gone quiet: the server sends a ping every 20 s.
     */
    const openStream = () => {
      if (stopped || polling) return;
      window.clearTimeout(reopenTimer);
      es?.close();
      lastData = Date.now();
      const source = (es = new EventSource("/api/events"));
      const alive = () => {
        lastData = Date.now();
        gotStreamData = true;
        attempts = 0;
      };
      source.onmessage = (e) => {
        alive();
        try {
          handleEvent(JSON.parse(e.data));
        } catch {}
      };
      source.addEventListener("ping", alive);
      source.onerror = () => {
        store.setState({ connected: false });
        if (source.readyState === EventSource.CLOSED && es === source) {
          attempts++;
          reopenTimer = window.setTimeout(openStream, Math.min(15_000, 1000 * attempts));
        }
      };
    };
    openStream();

    // The server sends "hello" at once. If it hasn't arrived, something is buffering the stream.
    const fallback = window.setTimeout(() => {
      if (gotStreamData || stopped) return;
      es?.close();
      es = null;
      void startPolling();
    }, 5000);

    /** Start over: a fresh connection brings "hello", which re-syncs everything. */
    const reconnect = () => {
      if (stopped) return;
      if (polling) {
        pollAbort.abort();
        pollAbort = new AbortController();
      } else openStream();
      flushOutbox();
    };

    // Quiet for too long (dead connection the phone never reported): reconnect.
    const watchdog = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastData > (polling ? 60_000 : 45_000)) reconnect();
    }, 10_000);

    const onVisible = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      if (activeChat) store.getState().markRead(activeChat);
      // Back from the background: phones often kill connections there without saying so.
      if (hiddenAt && Date.now() - hiddenAt > 5000) reconnect();
      hiddenAt = 0;
    };
    const onOnline = () => reconnect();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(fallback);
      window.clearTimeout(reopenTimer);
      window.clearInterval(watchdog);
      es?.close();
      pollAbort.abort();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onVisible);
    };
  }, []);

  // Unread count on the installed app's icon.
  const totalUnread = useChatStore((s) => s.conversations.reduce((n, c) => n + c.unread, 0));
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    (totalUnread ? nav.setAppBadge?.(totalUnread) : nav.clearAppBadge?.())?.catch(() => {});
  }, [totalUnread]);

  // Expire typing indicators.
  const typing = useChatStore((s) => s.typing);
  useEffect(() => {
    const live = Object.values(typing).filter((t) => t > Date.now());
    if (!live.length) return;
    const timer = window.setTimeout(() => store.setState((x) => ({ typing: { ...x.typing } })), Math.min(...live) - Date.now() + 50);
    return () => window.clearTimeout(timer);
  }, [typing]);

  return <>{children}</>;
}

/**
 * Everything at once (re-renders on any change). Prefer `useChatStore(selector)` in
 * components that only need a slice.
 */
export function useChat() {
  return useChatStore(useShallow((s) => s));
}

/** A clock that re-renders every 30s, for relative time labels. 0 during server render. */
let nowValue = 0;
const nowListeners = new Set<() => void>();
let nowTimer: number | undefined;

function subscribeNow(cb: () => void) {
  nowListeners.add(cb);
  if (nowListeners.size === 1) {
    nowValue = Date.now();
    nowTimer = window.setInterval(() => {
      nowValue = Date.now();
      nowListeners.forEach((l) => l());
    }, 30_000);
  }
  return () => {
    nowListeners.delete(cb);
    if (nowListeners.size === 0) window.clearInterval(nowTimer);
  };
}

export function useNow() {
  return useSyncExternalStore(
    subscribeNow,
    () => nowValue,
    () => 0,
  );
}

export const isTyping = (typing: Record<string, number>, conversationId: string) => {
  const until = typing[conversationId];
  return !!until && until > Date.now();
};

class UploadError extends Error {}

/** Upload with progress (fetch can't report upload progress). */
export function uploadFile(
  conversationId: string,
  file: File,
  meta: FileMeta | null | undefined,
  onProgress: (p: number) => void,
  to = `/api/conversations/${conversationId}/files`,
  /** End-to-end encrypted bytes to send instead (the real name only travels inside the message). */
  sealed?: Blob,
) {
  return new Promise<FileMeta>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", to ?? `/api/conversations/${conversationId}/files`);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-File-Name", sealed ? "file" : encodeURIComponent(file.name));
    if (sealed) xhr.setRequestHeader("X-Encrypted", "1");
    if (meta?.width && meta.height) {
      xhr.setRequestHeader("X-Width", String(meta.width));
      xhr.setRequestHeader("X-Height", String(meta.height));
    }
    if (meta?.duration) xhr.setRequestHeader("X-Duration", String(meta.duration));
    if (meta?.waveform?.length) xhr.setRequestHeader("X-Waveform", meta.waveform.join(","));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let body: { file?: FileMeta; error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status === 401) {
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/api/auth/logout");
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.file) resolve(body.file);
      else reject(xhr.status === 413 || xhr.status === 403 || xhr.status === 415 ? new UploadError(body.error ?? "Upload rejected") : new Error("Upload failed"));
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.send(sealed ?? file);
  });
}

/** Width/height of an image or video, so its bubble can reserve space before it loads. */
export function measure(file: File, url: string): Promise<{ width?: number; height?: number; duration?: number }> {
  return new Promise((resolve) => {
    if (file.type.startsWith("audio/")) {
      const a = new Audio();
      const t = window.setTimeout(() => resolve({}), 3000);
      a.preload = "metadata";
      a.onloadedmetadata = () => {
        window.clearTimeout(t);
        resolve(Number.isFinite(a.duration) ? { duration: Math.round(a.duration * 10) / 10 } : {});
      };
      a.onerror = () => resolve({});
      a.src = url;
      return;
    }
    const done = (width?: number, height?: number, duration?: number) =>
      resolve({
        ...(width && height ? { width, height } : {}),
        ...(duration && Number.isFinite(duration) ? { duration: Math.round(duration * 10) / 10 } : {}),
      });
    const timer = window.setTimeout(() => done(), 3000);
    const finish = (w?: number, h?: number, d?: number) => {
      window.clearTimeout(timer);
      done(w, h, d);
    };
    if (file.type.startsWith("image/")) {
      const img = new Image();
      img.onload = () => finish(img.naturalWidth, img.naturalHeight);
      img.onerror = () => finish();
      img.src = url;
    } else if (file.type.startsWith("video/")) {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.onloadedmetadata = () => finish(v.videoWidth, v.videoHeight, v.duration);
      v.onerror = () => finish();
      v.src = url;
    } else finish();
  });
}

/**
 * Who a Duet is with: a 1:1 chat's other person, or a room's other members.
 * `label` is the person's name for a chat, or the room's name.
 */
export function useDuetPeople(conversationId: string | null | undefined) {
  // Select stable objects from the store, then derive (a fresh array inside the selector would loop).
  const { meId, room, conversation } = useChatStore(
    useShallow((s) => ({
      meId: s.me.id,
      room: conversationId ? (s.rooms.find((r) => r.id === conversationId) ?? null) : null,
      conversation: conversationId ? (s.conversations.find((x) => x.id === conversationId) ?? null) : null,
    })),
  );
  return useMemo(() => {
    if (room) return { label: room.name, people: room.members.filter((u) => u.id !== meId), room, found: true };
    return { label: conversation?.other.name ?? "", people: conversation ? [conversation.other] : [], room: null, found: !!conversation };
  }, [room, conversation, meId]);
}
