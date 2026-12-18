import "server-only";
import { randomUUID } from "node:crypto";
import type { Duet, DuetComment, DuetKind, DuetMedia, QueuedSong } from "@/lib/types";
import { memberIds } from "./chat";
import { db } from "./db";
import { deleteFile } from "./files";
import { hub } from "./realtime";
import { youtubeId } from "@/lib/youtube";
import { getVideo } from "./movies";
import { track } from "./analytics";
import { cleanSongName } from "@/lib/song-title";

/**
 * Duet: a shared song or video per chat. Each state carries the server clock so
 * clients can work out where in the song everyone should be right now.
 * The state is saved to the database, so a restart or deploy picks up where it was.
 */

const LISTENER_TTL_MS = 60_000;
const QUEUE_MAX = 50;
/** A Duet nobody listened to for this long ends. */
const IDLE_END_MS = 10 * 60_000;
/** Videos are big: one not played in this long is deleted (songs are kept). */
const VIDEO_KEEP_MS = 14 * 24 * 3600_000;

export type Song = { fileId: string; title: string; duration: number | null; kind: DuetKind };

type Room = { duet: Duet; seen: Map<string, number> };

class Duets {
  private rooms = new Map<string, Room>();
  private reacted = new Map<string, number[]>();
  private called = new Map<string, number>();

  constructor() {
    this.restore();
    setInterval(() => this.sweep(), 15_000).unref?.();
    setInterval(() => void sweepVideos(), 3600_000).unref?.();
  }

  get(conversationId: string) {
    return this.rooms.get(conversationId)?.duet ?? null;
  }

  start(conversationId: string, userId: string, song: Song) {
    track(userId, "duet", song.kind);
    const prev = this.rooms.get(conversationId);
    const now = Date.now();
    const seen = prev?.seen ?? new Map<string, number>();
    seen.set(userId, now);
    const duet: Duet = {
      ...song,
      startedBy: userId,
      playing: true,
      position: 0,
      updatedAt: now,
      by: userId,
      rev: (prev?.duet.rev ?? 0) + 1,
      listeners: [...seen.keys()],
      queue: prev?.duet.queue ?? [],
      repeat: prev?.duet.repeat ?? "off",
    };
    this.rooms.set(conversationId, { duet, seen });
    remember(conversationId, song, userId);
    this.changed(conversationId);
    return duet;
  }

  control(conversationId: string, userId: string, action: "play" | "pause" | "seek", position: number) {
    const room = this.rooms.get(conversationId);
    if (!room) return null;
    const now = Date.now();
    const playing = action === "play" ? true : action === "pause" ? false : room.duet.playing;
    const max = room.duet.duration ?? 24 * 3600;
    room.seen.set(userId, now);
    room.duet = {
      ...room.duet,
      playing,
      position: Math.max(0, Math.min(position, max)),
      updatedAt: now,
      by: userId,
      rev: room.duet.rev + 1,
      listeners: [...room.seen.keys()],
    };
    this.changed(conversationId);
    return room.duet;
  }

  /** Add to Up next. Returns null if the queue is full. */
  enqueue(conversationId: string, userId: string, song: Song) {
    const room = this.rooms.get(conversationId);
    if (!room || room.duet.queue.length >= QUEUE_MAX) return null;
    const item: QueuedSong = { id: randomUUID(), ...song, addedBy: userId };
    remember(conversationId, song, userId);
    return this.setQueue(conversationId, room, [...room.duet.queue, item]);
  }

  unqueue(conversationId: string, itemId: string) {
    const room = this.rooms.get(conversationId);
    if (!room) return null;
    return this.setQueue(conversationId, room, room.duet.queue.filter((q) => q.id !== itemId));
  }

  /** Move one Up next item to position `to` (0 = plays next). */
  move(conversationId: string, itemId: string, to: number) {
    const room = this.rooms.get(conversationId);
    if (!room) return null;
    const queue = [...room.duet.queue];
    const from = queue.findIndex((q) => q.id === itemId);
    if (from < 0) return room.duet;
    const [item] = queue.splice(from, 1);
    queue.splice(Math.max(0, Math.min(Math.trunc(to) || 0, queue.length)), 0, item);
    return this.setQueue(conversationId, room, queue);
  }

  shuffle(conversationId: string) {
    const room = this.rooms.get(conversationId);
    if (!room) return null;
    const queue = [...room.duet.queue];
    for (let i = queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [queue[i], queue[j]] = [queue[j], queue[i]];
    }
    return this.setQueue(conversationId, room, queue);
  }

  /**
   * Move to the next song. With `onlyIf`, only when that song is still the current one
   * (both phones report the end of a song; the second report must not skip another).
   * Returns the song that started, or null (queue empty: the current song stays, paused at its end).
   */
  advance(conversationId: string, userId: string, onlyIf?: string): QueuedSong | null {
    const room = this.rooms.get(conversationId);
    if (!room || (onlyIf && room.duet.fileId !== onlyIf)) return null;
    const d = room.duet;
    // Repeat one: a song that finished on its own starts again.
    if (onlyIf && d.repeat === "one") {
      this.control(conversationId, userId, "play", 0);
      return null;
    }
    // Repeat all: the song that's ending joins the back of Up next.
    const queue =
      d.repeat === "all"
        ? [...d.queue, { id: randomUUID(), fileId: d.fileId, title: d.title, duration: d.duration, kind: d.kind, addedBy: d.startedBy }]
        : d.queue;
    const [next, ...rest] = queue;
    if (!next) {
      if (onlyIf) this.control(conversationId, userId, "pause", room.duet.duration ?? room.duet.position);
      return null;
    }
    room.duet = { ...room.duet, queue: rest };
    this.start(conversationId, next.addedBy, { fileId: next.fileId, title: next.title, duration: next.duration, kind: next.kind });
    return next;
  }

  /** Repeat off / all / one, for everyone in the Duet. */
  setRepeat(conversationId: string, mode: "off" | "all" | "one") {
    const room = this.rooms.get(conversationId);
    if (!room) return null;
    room.duet = { ...room.duet, repeat: mode, rev: room.duet.rev + 1 };
    this.changed(conversationId);
    return room.duet;
  }

  /** Put a song at the front of Up next (used by "previous": the current one plays again after it). */
  pushFront(conversationId: string, song: QueuedSong) {
    const room = this.rooms.get(conversationId);
    if (!room) return;
    room.duet = { ...room.duet, queue: [song, ...room.duet.queue].slice(0, QUEUE_MAX) };
  }

  /** Heartbeat from a listening device; `here: false` when it stops listening. */
  listen(conversationId: string, userId: string, here: boolean) {
    const room = this.rooms.get(conversationId);
    if (!room) return null;
    const had = room.seen.has(userId);
    if (here) room.seen.set(userId, Date.now());
    else room.seen.delete(userId);
    if (had !== here) this.touch(conversationId, room);
    return room.duet;
  }

  /** YouTube doesn't tell us a video's length up front: the first player to load it does. */
  learnDuration(conversationId: string, fileId: string, seconds: number) {
    const room = this.rooms.get(conversationId);
    if (!room || room.duet.fileId !== fileId || room.duet.duration || !(seconds > 0 && seconds < 24 * 3600)) return room?.duet ?? null;
    const duration = Math.round(seconds * 10) / 10;
    db.prepare("UPDATE duet_links SET duration = ? WHERE conversation_id = ? AND video_id = ?").run(duration, conversationId, fileId);
    db.prepare("UPDATE duet_movies SET duration = ? WHERE conversation_id = ? AND video_id = ?").run(duration, conversationId, fileId);
    room.duet = { ...room.duet, duration };
    this.changed(conversationId);
    return room.duet;
  }

  /** All live Duets in these chats (the chat list shows them). */
  forConversations(ids: string[]) {
    const out: Record<string, Duet> = {};
    for (const id of ids) {
      const d = this.get(id);
      if (d) out[id] = d;
    }
    return out;
  }

  /** "Call them in": at most once every 30 seconds per chat. Returns false if too soon. */
  mayCall(conversationId: string, userId: string) {
    const key = `${conversationId}:${userId}`;
    const last = this.called.get(key) ?? 0;
    if (Date.now() - last < 30_000) return false;
    this.called.set(key, Date.now());
    return true;
  }

  /** A floating emoji for everyone in the Duet. At most 6 per user every 3 seconds. */
  react(conversationId: string, userId: string, emoji: string) {
    const now = Date.now();
    const recent = (this.reacted.get(userId) ?? []).filter((t) => now - t < 3000);
    if (recent.length >= 6) return false;
    this.reacted.set(userId, [...recent, now]);
    hub.publish(memberIds(conversationId), { type: "duetReaction", conversationId, userId, emoji, id: randomUUID() });
    return true;
  }

  stop(conversationId: string) {
    // The live chat goes with the Duet.
    clearDuetComments(conversationId);
    if (!this.rooms.delete(conversationId)) return;
    db.prepare("DELETE FROM duet_state WHERE conversation_id = ?").run(conversationId);
    this.broadcast(conversationId);
  }

  /** Files that are playing or waiting in any Duet (never cleaned up). */
  inUse() {
    const ids = new Set<string>();
    for (const { duet } of this.rooms.values()) {
      ids.add(duet.fileId);
      duet.queue.forEach((q) => ids.add(q.fileId));
    }
    return ids;
  }

  private setQueue(conversationId: string, room: Room, queue: QueuedSong[]) {
    room.duet = { ...room.duet, queue, rev: room.duet.rev + 1 };
    this.changed(conversationId);
    return room.duet;
  }

  /** Listener changes are broadcast but not saved (they come back with the next heartbeat). */
  private touch(conversationId: string, room: Room) {
    room.duet = { ...room.duet, listeners: [...room.seen.keys()] };
    this.broadcast(conversationId);
  }

  private changed(conversationId: string) {
    const duet = this.get(conversationId);
    if (duet) {
      db.prepare(
        "INSERT INTO duet_state (conversation_id, data) VALUES (?, ?) ON CONFLICT DO UPDATE SET data = excluded.data",
      ).run(conversationId, JSON.stringify(duet));
    }
    this.broadcast(conversationId);
  }

  private broadcast(conversationId: string) {
    hub.publish(memberIds(conversationId), {
      type: "duet",
      conversationId,
      duet: this.get(conversationId),
      serverNow: Date.now(),
    });
  }

  /** Back after a restart: same song, same spot. Listeners get a minute to check back in. */
  private restore() {
    const rows = db.prepare("SELECT conversation_id, data FROM duet_state").all() as { conversation_id: string; data: string }[];
    const now = Date.now();
    for (const row of rows) {
      try {
        const saved = JSON.parse(row.data) as Duet;
        if (now - saved.updatedAt > 6 * 3600_000 && !saved.playing) throw new Error("stale");
        const duet: Duet = {
          ...saved,
          kind: saved.kind ?? "audio",
          queue: (saved.queue ?? []).map((q) => ({ ...q, kind: q.kind ?? "audio" })),
        };
        const seen = new Map(duet.listeners.map((id) => [id, now] as const));
        this.rooms.set(row.conversation_id, { duet, seen });
      } catch {
        db.prepare("DELETE FROM duet_state WHERE conversation_id = ?").run(row.conversation_id);
      }
    }
  }

  private sweep() {
    const now = Date.now();
    const cutoff = now - LISTENER_TTL_MS;
    for (const [conversationId, room] of this.rooms) {
      let changed = false;
      for (const [userId, at] of room.seen) {
        if (at < cutoff) {
          room.seen.delete(userId);
          changed = true;
        }
      }
      // Nobody listening for a while: end it so a stale song doesn't linger.
      if (!room.seen.size && now - room.duet.updatedAt > IDLE_END_MS) this.stop(conversationId);
      else if (changed) this.touch(conversationId, room);
    }
  }
}

const g = globalThis as unknown as { __dechatDuets3?: Duets; __dechatDuetChat?: Map<string, DuetComment[]> };
export const duets = (g.__dechatDuets3 ??= new Duets());

/* Live chat during a Duet: memory only, the last 200 comments, wiped when the Duet ends. */
const LIVE_MAX = 200;
const liveChat = (g.__dechatDuetChat ??= new Map<string, DuetComment[]>());
export const duetComments = (conversationId: string) => liveChat.get(conversationId) ?? [];
export function addDuetComment(conversationId: string, comment: DuetComment) {
  const list = [...duetComments(conversationId), comment].slice(-LIVE_MAX);
  liveChat.set(conversationId, list);
  hub.publish(memberIds(conversationId), { type: "duetComment", conversationId, comment });
}
export function clearDuetComments(conversationId: string) {
  liveChat.delete(conversationId);
}

/** Record a song/video in the chat's "Played in this chat" list (newest first). */
function remember(conversationId: string, song: Song, userId: string) {
  // External links (YouTube, direct media URLs, embeds) live in duet_links, keyed by the
  // URL/id and tagged with their kind. Uploaded files (fileId is a file row) go in duet_media.
  const isExternal = song.kind === "youtube" || /^https?:\/\//i.test(song.fileId);
  if (song.kind === "movie") {
    db.prepare(
      `INSERT INTO duet_movies (conversation_id, video_id, title, duration, added_by, at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET at = excluded.at, title = excluded.title, duration = excluded.duration`,
    ).run(conversationId, song.fileId, song.title, song.duration, userId, Date.now());
  } else if (isExternal) {
    db.prepare(
      `INSERT INTO duet_links (conversation_id, video_id, title, duration, added_by, at, kind) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET at = excluded.at, title = excluded.title, duration = excluded.duration, kind = excluded.kind`,
    ).run(conversationId, song.fileId, song.title, song.duration, userId, Date.now(), song.kind);
  } else {
    db.prepare(
      `INSERT INTO duet_media (conversation_id, file_id, added_by, at) VALUES (?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET at = excluded.at`,
    ).run(conversationId, song.fileId, userId, Date.now());
  }
  hub.publish(memberIds(conversationId), { type: "duetLibrary", conversationId });
}

/**
 * A YouTube video for a Duet. YouTube's oEmbed gives the title without an API key,
 * and refuses videos whose owners don't allow playing them outside YouTube.
 */
export async function youtubeSong(conversationId: string, input: string): Promise<Song | { error: string }> {
  const id = youtubeId(input);
  if (!id) return { error: "That doesn't look like a YouTube link" };
  const known = db
    .prepare("SELECT title, duration FROM duet_links WHERE conversation_id = ? AND video_id = ?")
    .get(conversationId, id) as { title: string; duration: number | null } | undefined;
  if (known) return { fileId: id, title: known.title, duration: known.duration, kind: "youtube" };
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`,
      { signal: AbortSignal.timeout(6000) },
    );
    if (res.status === 401 || res.status === 403) return { error: "This video can't be played outside YouTube" };
    if (!res.ok) return { error: "Couldn't find that video" };
    const data = (await res.json()) as { title?: string };
    const title = String(data.title ?? "").trim().slice(0, 150) || "YouTube video";
    return { fileId: id, title, duration: null, kind: "youtube" };
  } catch {
    return { error: "Couldn't reach YouTube. Try again." };
  }
}

/**
 * A movie (or one episode) from deChat Movies, for a Duet. Everyone in the chat can
 * stream published titles, so nothing is copied or uploaded.
 */
export function movieSong(videoId: string, isAdmin: boolean): Song | null {
  const v = getVideo(videoId);
  if (!v || (!v.published && !isAdmin)) return null;
  const m = db.prepare("SELECT title, kind FROM movies WHERE id = ?").get(v.movie_id) as { title: string; kind: string } | undefined;
  if (!m) return null;
  const ep = m.kind === "series" && (v.season || v.episode) ? ` · S${v.season} E${v.episode}${v.title ? ` ${v.title}` : ""}` : "";
  return { fileId: v.id, title: `${m.title}${ep}`.slice(0, 150), duration: v.duration ?? null, kind: "movie" };
}

export function duetLibrary(conversationId: string): DuetMedia[] {
  const links = db
    .prepare(
      `SELECT video_id AS fileId, title, duration, added_by AS addedBy, at, kind FROM duet_links
        WHERE conversation_id = ? ORDER BY at DESC LIMIT 40`,
    )
    .all(conversationId) as (Omit<DuetMedia, "kind"> & { kind: DuetKind | null })[];
  const movies = db
    .prepare(
      `SELECT video_id AS fileId, title, duration, added_by AS addedBy, at FROM duet_movies
        WHERE conversation_id = ? ORDER BY at DESC LIMIT 40`,
    )
    .all(conversationId) as Omit<DuetMedia, "kind">[];
  return [...uploadedLibrary(conversationId), ...links.map((l) => ({ ...l, kind: l.kind ?? ("youtube" as const) })), ...movies.map((l) => ({ ...l, kind: "movie" as const }))]
    .sort((a, b) => b.at - a.at)
    .slice(0, 40);
}

function uploadedLibrary(conversationId: string): DuetMedia[] {
  const rows = db
    .prepare(
      `SELECT d.file_id AS fileId, f.name, f.type, f.duration, d.added_by AS addedBy, d.at
         FROM duet_media d JOIN files f ON f.id = d.file_id
        WHERE d.conversation_id = ? ORDER BY d.at DESC LIMIT 40`,
    )
    .all(conversationId) as { fileId: string; name: string; type: string; duration: number | null; addedBy: string; at: number }[];
  return rows.map((r) => ({
    fileId: r.fileId,
    title: songTitle(r.name),
    kind: r.type.startsWith("video/") ? "video" : "audio",
    duration: r.duration ?? null,
    addedBy: r.addedBy,
    at: r.at,
  }));
}

/**
 * Take a song/video off this chat's "Played in this chat" list. A file uploaded
 * only for the Duet (not shared as a message) is deleted from disk too.
 */
export async function forgetMedia(conversationId: string, fileId: string): Promise<string | null> {
  const room = duets.get(conversationId);
  if (room?.fileId === fileId) return "That one is playing now. End the Duet first.";
  if (room?.queue.some((q) => q.fileId === fileId)) return "That one is in Up next. Remove it there first.";
  const link = db.prepare("DELETE FROM duet_links WHERE conversation_id = ? AND video_id = ?").run(conversationId, fileId);
  const movie = db.prepare("DELETE FROM duet_movies WHERE conversation_id = ? AND video_id = ?").run(conversationId, fileId);
  const media = db.prepare("DELETE FROM duet_media WHERE conversation_id = ? AND file_id = ?").run(conversationId, fileId);
  if (!link.changes && !media.changes && !movie.changes) return "Already removed";
  if (media.changes) {
    const shared = db.prepare("SELECT 1 FROM messages WHERE file_id = ?").get(fileId);
    const elsewhere = db.prepare("SELECT 1 FROM duet_media WHERE file_id = ?").get(fileId);
    if (!shared && !elsewhere && !duets.inUse().has(fileId)) await deleteFile(fileId).catch(() => {});
  }
  hub.publish(memberIds(conversationId), { type: "duetLibrary", conversationId });
  return null;
}

export const isInLibrary = (conversationId: string, fileId: string) =>
  !!db.prepare("SELECT 1 FROM duet_media WHERE conversation_id = ? AND file_id = ?").get(conversationId, fileId);

/** Delete Duet videos nobody played for two weeks (they take a lot of disk). */
async function sweepVideos() {
  const old = db
    .prepare(
      // Not played in ANY chat for two weeks (a video can be reused in several), and never sent as a message.
      `SELECT d.file_id AS id FROM duet_media d JOIN files f ON f.id = d.file_id
        WHERE f.type LIKE 'video/%'
          AND d.file_id NOT IN (SELECT file_id FROM messages WHERE file_id IS NOT NULL)
        GROUP BY d.file_id HAVING MAX(d.at) < ?`,
    )
    .all(Date.now() - VIDEO_KEEP_MS) as { id: string }[];
  const busy = duets.inUse();
  for (const { id } of old) if (!busy.has(id)) await deleteFile(id).catch(() => {});
}

/** "01 - My Song (Remastered).mp3" → "01 - My Song (Remastered)" */
export const songTitle = (fileName: string) => cleanSongName(fileName).slice(0, 150) || "Song";
