"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { uuid } from "@/lib/format";
import { clearNotifications, disablePush } from "./notifications";
import { LIMITS, type Circle, type ConversationSummary, type Duet, type DuetMedia, type FileMeta, type ReplyQuote, type Message, type ServerEvent, type Sticker, type User, type DuetRoom } from "@/lib/types";

export type DuetAction =
  | { action: "start" | "queue"; fileId: string }
  | { action: "start" | "queue"; youtube: string }
  | { action: "duration"; fileId: string; seconds: number }
  | { action: "call" }
  | { action: "unqueue"; itemId: string }
  | { action: "move"; itemId: string; to: number }
  | { action: "shuffle" }
  | { action: "react"; emoji: string }
  | { action: "next" }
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
  circleLoaded: boolean;
  uploadError: string;
  duets: Record<string, Duet | null | undefined>;
  /** Songs and videos played in each chat's Duet, newest first. */
  duetLibrary: Record<string, DuetMedia[] | undefined>;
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
  ) => Promise<void>;
  /** Change the text of one of my messages. Rejects with the server's reason. */
  editMessage: (message: Message, text: string) => Promise<void>;
  retry: (message: Message) => void;
  clearUploadError: () => void;
  markRead: (conversationId: string) => void;
  notifyTyping: (conversationId: string) => void;
  openChatWith: (userId: string) => Promise<string>;
  addToCircle: (userId: string) => Promise<void>;
  removeFromCircle: (userId: string) => Promise<void>;
  setActive: (conversationId: string | null) => void;
  loadDuet: (conversationId: string) => Promise<void>;
  duetAction: (conversationId: string, body: DuetAction) => Promise<void>;
  /** Best estimate of the server clock, in ms. */
  serverNow: () => number;
  updateProfile: (patch: { name?: string; username?: string }) => Promise<void>;
  uploadAvatar: (jpeg: Blob) => Promise<void>;
  removeAvatar: () => Promise<void>;
  logout: () => Promise<void>;
};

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
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `Request failed (${res.status})`);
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
const uploads = new Map<string, { file: File; fileId?: string }>();

/** Other features (voice calls) can listen to the live event stream. */
const eventListeners = new Set<(event: ServerEvent) => void>();
export function onServerEvent(fn: (event: ServerEvent) => void) {
  eventListeners.add(fn);
  return () => void eventListeners.delete(fn);
}

const UNSET_ME: User = { id: "", username: "", name: "" };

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
      let fileId: string | undefined;
      const pending = uploads.get(msg.id);
      if (pending) {
        pending.fileId ??= (await uploadFile(msg.conversationId, pending.file, msg.file, (progress) => patchMessage(msg, { progress }))).id;
        fileId = pending.fileId;
      } else if (msg.file?.id) {
        fileId = msg.file.id; // a reused file: already on the server
      }
      const { message } = await api<{ message: Message }>(`/api/conversations/${msg.conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({ id: msg.id, text: msg.text, fileId, replyTo: msg.replyTo?.id, sticker: msg.sticker?.id }),
      });
      uploads.delete(msg.id);
      setThread(msg.conversationId, (list) =>
        upsertMessage(
          list.filter((m) => m.id !== msg.id),
          { ...message, localUrl: msg.localUrl },
        ),
      );
    } catch (err) {
      if (err instanceof UploadError) set({ uploadError: err.message });
      patchMessage(msg, { status: "failed" });
    }
  };

  return {
    me: UNSET_ME,
    conversations: [],
    loaded: false,
    // Assume connected until a connection actually fails, so no banner flashes on first load.
    connected: true,
    online: new Set(),
    typing: {},
    messages: {},
    circle: { circle: [], incoming: [], outgoing: [] },
    circleIds: new Set(),
    circleLoaded: false,
    uploadError: "",
    duets: {},
    duetLibrary: {},
    rooms: [],
    roomsLoaded: false,

    createRoom: async (name, members) => {
      const { room } = await api<{ room: DuetRoom }>("/api/rooms", { method: "POST", body: JSON.stringify({ name, members }) });
      set((s) => ({ rooms: [room, ...s.rooms.filter((r) => r.id !== room.id)] }));
      refreshConversations().catch(() => {});
      return room;
    },
    addToRoom: async (roomId, members) => {
      const { room } = await api<{ room: DuetRoom }>(`/api/rooms/${roomId}`, { method: "PATCH", body: JSON.stringify({ add: members }) });
      set((s) => ({ rooms: s.rooms.map((r) => (r.id === room.id ? room : r)) }));
    },
    renameRoom: async (roomId, name) => {
      const { room } = await api<{ room: DuetRoom }>(`/api/rooms/${roomId}`, { method: "PATCH", body: JSON.stringify({ name }) });
      set((s) => ({ rooms: s.rooms.map((r) => (r.id === room.id ? room : r)) }));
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
        const res = await api<{ message: Message }>(`/api/conversations/${message.conversationId}/messages/${message.id}`, {
          method: "PATCH",
          body: JSON.stringify({ text }),
        });
        apply(res.message);
      } catch (err) {
        apply({ ...message, text: before });
        throw err;
      }
    },

    sendFile: async (conversationId, file, caption = "", extra, replyTo) => {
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
        conversations: s.conversations.some((c) => c.id === conversation.id) ? s.conversations : sortConversations([...s.conversations, conversation]),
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

    setActive: (conversationId) => {
      activeChat = conversationId;
      if (conversationId) get().markRead(conversationId);
    },

    loadDuet: async (conversationId) => {
      const t0 = Date.now();
      const res = await api<{ duet: Duet | null; library: DuetMedia[]; serverNow: number }>(`/api/conversations/${conversationId}/duet`);
      noteServerTime(res.serverNow, t0, Date.now());
      applyDuet(conversationId, res.duet);
      set((s) => ({ duetLibrary: { ...s.duetLibrary, [conversationId]: res.library } }));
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
  m ? { id: m.id, senderId: m.senderId, text: m.text.slice(0, 200), fileType: m.file?.type ?? null } : null;

/** Put an edited message in the thread, and refresh quotes of it in replies. */
function applyEdit(list: Message[], m: Message) {
  return list.map((x) =>
    x.id === m.id
      ? { ...x, text: m.text, editedAt: m.editedAt }
      : x.replyTo?.id === m.id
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

function applyDuet(conversationId: string, duet: Duet | null) {
  store.setState((s) => {
    const cur = s.duets[conversationId];
    // Ignore an update older than what we already show (e.g. our own optimistic change).
    if (cur && duet && duet.rev < cur.rev && duet.updatedAt < cur.updatedAt) return {};
    return { duets: { ...s.duets, [conversationId]: duet } };
  });
}

function setCircle(circle: Circle) {
  store.setState({ circle, circleIds: new Set(circle.circle.map((u) => u.id)), circleLoaded: true });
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
  store.setState({ rooms, roomsLoaded: true });
}

async function refreshConversations() {
  const { conversations } = await api<{ conversations: ConversationSummary[] }>("/api/conversations");
  // The chat on screen is read, even if this list was fetched a moment before the "read" landed
  // (e.g. the app was just opened from a notification).
  const open = activeChat && document.visibilityState === "visible" ? activeChat : null;
  const stale = open ? conversations.find((c) => c.id === open && c.unread) : undefined;
  store.setState({
    conversations: sortConversations(stale ? conversations.map((c) => (c.id === open ? { ...c, unread: 0 } : c)) : conversations),
    loaded: true,
  });
  if (stale) store.getState().markRead(stale.id);
}

async function fetchThread(conversationId: string) {
  const { messages } = await api<{ messages: Message[] }>(`/api/conversations/${conversationId}/messages`);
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
  const s = store.getState();
  const me = s.me;
  switch (event.type) {
    case "hello": {
      store.setState({ connected: true, online: new Set(event.online) });
      if (!firstHello) {
        // Reconnected: catch up on anything missed while offline.
        refreshConversations().catch(() => {});
        refreshCircle().catch(() => {});
        refreshRooms().catch(() => {});
        loadedThreads.forEach((id) => fetchThread(id).catch(() => {}));
        refreshDuets().catch(() => {});
      }
      firstHello = false;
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
        conversations: x.conversations.map((c) => (c.lastMessage?.id === m.id ? { ...c, lastMessage: { ...c.lastMessage, text: m.text } } : c)),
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
      if (fromOther) store.setState((x) => ({ typing: { ...x.typing, [msg.conversationId]: 0 } }));

      if (!s.conversations.some((c) => c.id === msg.conversationId)) {
        // A brand-new chat someone started with us.
        api<{ conversation: ConversationSummary }>(`/api/conversations/${msg.conversationId}`)
          .then(({ conversation }) =>
            store.setState((x) => ({
              conversations: sortConversations([...x.conversations.filter((c) => c.id !== conversation.id), conversation]),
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
    case "rooms":
      // A group was created, renamed, or its people changed: its row in the chat list too.
      refreshRooms().catch(() => {});
      refreshConversations().catch(() => {});
      break;
    case "user": {
      // Someone (maybe me, on another device) changed their name, username or photo.
      const u = event.user;
      if (u.id === me.id) {
        store.setState({ me: u });
        break;
      }
      const swap = (list: User[]) => list.map((x) => (x.id === u.id ? u : x));
      store.setState((x) => ({
        conversations: x.conversations.map((c) =>
          c.members ? { ...c, members: swap(c.members) } : c.other.id === u.id ? { ...c, other: u } : c,
        ),
        rooms: x.rooms.map((r) => ({ ...r, members: swap(r.members) })),
      }));
      setCircle({ circle: swap(s.circle.circle), incoming: swap(s.circle.incoming), outgoing: swap(s.circle.outgoing) });
      break;
    }
    case "duet":
      noteServerTime(event.serverNow);
      applyDuet(event.conversationId, event.duet);
      break;
    case "duetLibrary":
      if (s.duetLibrary[event.conversationId]) s.loadDuet(event.conversationId).catch(() => {});
      break;
    case "typing":
      store.setState((x) => ({ typing: { ...x.typing, [event.conversationId]: Date.now() + 3500 } }));
      break;
    case "read":
      store.setState((x) => ({
        conversations: x.conversations.map((c) => {
          if (c.id !== event.conversationId) return c;
          return event.userId === me.id ? { ...c, unread: 0 } : { ...c, otherLastReadAt: event.at };
        }),
      }));
      // Read on another device: its notifications go away here too.
      if (event.userId === me.id) clearNotifications(event.conversationId);
      break;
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

  useEffect(() => {
    refreshConversations().catch(() => {});
    refreshCircle().catch(() => {});
    refreshRooms().catch(() => {});
    refreshDuets().catch(() => {});
    firstHello = true;
    let gotStreamData = false;
    let stopped = false;
    const pollAbort = new AbortController();

    const startPolling = async () => {
      let cursor = 0;
      while (!stopped) {
        try {
          const res = await fetch(`/api/poll?cursor=${cursor}`, { signal: pollAbort.signal, cache: "no-store" });
          if (res.status === 401) {
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination
            window.location.assign("/api/auth/logout");
            return;
          }
          if (!res.ok) throw new Error(String(res.status));
          const data: { cursor: number; events: ServerEvent[] } = await res.json();
          cursor = data.cursor;
          store.setState({ connected: true });
          data.events.forEach(handleEvent);
        } catch {
          if (stopped) return;
          store.setState({ connected: false });
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    };

    const es = new EventSource("/api/events");
    es.onmessage = (e) => {
      gotStreamData = true;
      try {
        handleEvent(JSON.parse(e.data));
      } catch {}
    };
    es.onerror = () => store.setState({ connected: false });

    // The server sends "hello" immediately. If it hasn't arrived, something is buffering the stream.
    const fallback = window.setTimeout(() => {
      if (gotStreamData || stopped) return;
      es.close();
      void startPolling();
    }, 5000);

    const onVisible = () => {
      if (document.visibilityState === "visible" && activeChat) store.getState().markRead(activeChat);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(fallback);
      es.close();
      pollAbort.abort();
      document.removeEventListener("visibilitychange", onVisible);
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
) {
  return new Promise<FileMeta>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", to);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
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
    xhr.send(file);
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
