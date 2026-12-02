import "server-only";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { open, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { localPath, store } from "./blobs";
import { DATA_DIR, db, transaction } from "./db";
import { makeStreamable } from "./media";
import { MOVIE_MAX, videoKey } from "./movies";

/**
 * Resumable movie uploads, so big files never depend on one long request.
 *
 *  1. start:    the browser describes the file; we hand back an upload id.
 *  2. chunks:   it sends the file in pieces (PUT with ?offset=), in order. Every piece is
 *               written at its offset, so a retried piece is harmless, and "received" tells
 *               the browser where to carry on after a drop, a reload, or a closed app.
 *  3. complete: once every byte is here, we finish in the background (fix MP4s that won't
 *               stream, add it to the title, copy it to R2) and the browser polls for "done".
 *
 * Partial files live at DATA_DIR/uploads/<uploadId>; unfinished ones are swept after 3 days.
 */

export const CHUNK_MAX = 16 * 1024 * 1024; // the browser sends 8 MB; a little room for others
const STALE_MS = 3 * 24 * 3600_000;
const UPLOAD_DIR = path.join(/*turbopackIgnore: true*/ DATA_DIR, "uploads");
mkdirSync(UPLOAD_DIR, { recursive: true });
const partPath = (id: string) => path.join(/*turbopackIgnore: true*/ UPLOAD_DIR, id);

db.exec(`
  CREATE TABLE IF NOT EXISTS movie_uploads (
    id         TEXT PRIMARY KEY,
    movie_id   TEXT NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL,
    name       TEXT NOT NULL,
    type       TEXT NOT NULL,
    size       INTEGER NOT NULL,
    received   INTEGER NOT NULL DEFAULT 0,
    season     INTEGER NOT NULL DEFAULT 0,
    episode    INTEGER NOT NULL DEFAULT 0,
    title      TEXT NOT NULL DEFAULT '',
    duration   REAL,
    width      INTEGER,
    height     INTEGER,
    status     TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'processing', 'done', 'failed')),
    video_id   TEXT,
    error      TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS movie_uploads_movie ON movie_uploads(movie_id, status);
`);

type UploadRow = {
  id: string;
  movie_id: string;
  user_id: string;
  name: string;
  type: string;
  size: number;
  received: number;
  season: number;
  episode: number;
  title: string;
  duration: number | null;
  width: number | null;
  height: number | null;
  status: "uploading" | "processing" | "done" | "failed";
  video_id: string | null;
  error: string | null;
  created_at: number;
  updated_at: number;
};

export type UploadInfo = {
  id: string;
  movieId: string;
  name: string;
  size: number;
  received: number;
  season: number;
  episode: number;
  status: UploadRow["status"];
  videoId: string | null;
  error: string | null;
};

const info = (r: UploadRow): UploadInfo => ({
  id: r.id,
  movieId: r.movie_id,
  name: r.name,
  size: r.size,
  received: r.received,
  season: r.season,
  episode: r.episode,
  status: r.status,
  videoId: r.video_id,
  error: r.error,
});

const get = (id: string) => db.prepare("SELECT * FROM movie_uploads WHERE id = ?").get(id) as UploadRow | undefined;
export const getUpload = (id: string) => {
  const r = get(id);
  return r ? info(r) : null;
};

/** Unfinished uploads for a title (so the page can offer to resume them). */
export function openUploads(movieId: string) {
  return (
    db
      .prepare("SELECT * FROM movie_uploads WHERE movie_id = ? AND status IN ('uploading', 'processing', 'failed') ORDER BY created_at")
      .all(movieId) as UploadRow[]
  ).map(info);
}

export function startUpload(
  movieId: string,
  userId: string,
  meta: {
    name: string;
    type: string;
    size: number;
    season: number;
    episode: number;
    title: string;
    duration?: number;
    width?: number;
    height?: number;
  },
) {
  if (meta.size <= 0 || meta.size > MOVIE_MAX) throw new RangeError("size");
  // Same file again for the same title (e.g. after closing the app)? Carry on with that one.
  const same = db
    .prepare("SELECT * FROM movie_uploads WHERE movie_id = ? AND name = ? AND size = ? AND status = 'uploading' ORDER BY updated_at DESC LIMIT 1")
    .get(movieId, meta.name, meta.size) as UploadRow | undefined;
  if (same) {
    db.prepare("UPDATE movie_uploads SET season = ?, episode = ?, title = ?, updated_at = ? WHERE id = ?").run(
      meta.season,
      meta.episode,
      meta.title,
      Date.now(),
      same.id,
    );
    return info(get(same.id)!);
  }
  const id = randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO movie_uploads (id, movie_id, user_id, name, type, size, season, episode, title, duration, width, height, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    movieId,
    userId,
    meta.name,
    meta.type,
    meta.size,
    meta.season,
    meta.episode,
    meta.title,
    meta.duration ?? null,
    meta.width ?? null,
    meta.height ?? null,
    now,
    now,
  );
  return info(get(id)!);
}

export class OffsetMismatch extends Error {
  constructor(public received: number) {
    super("offset");
  }
}

// One write at a time per upload, so two retries of the same piece can't interleave.
const locks = new Map<string, Promise<unknown>>();
function serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const next = (locks.get(id) ?? Promise.resolve()).then(fn, fn);
  locks.set(
    id,
    next.catch(() => {}),
  );
  return next;
}

/**
 * Write one piece at `offset`. A piece we already have is accepted again (a retry after a
 * lost reply). A piece from the future (a gap) is refused with where to carry on from.
 */
export function writeChunk(id: string, offset: number, bytes: Uint8Array) {
  return serial(id, async () => {
    const r = get(id);
    if (!r || r.status !== "uploading") throw new Error("gone");
    if (offset > r.received) throw new OffsetMismatch(r.received);
    const end = offset + bytes.length;
    if (end > r.size) throw new RangeError("too long");
    if (end <= r.received) return r.received; // already have all of it
    const fh = await open(/*turbopackIgnore: true*/ partPath(id), r.received === 0 && offset === 0 ? "w" : "r+").catch(() =>
      open(/*turbopackIgnore: true*/ partPath(id), "w"),
    );
    try {
      await fh.write(bytes, 0, bytes.length, offset);
      await fh.datasync();
    } finally {
      await fh.close();
    }
    db.prepare("UPDATE movie_uploads SET received = ?, updated_at = ? WHERE id = ?").run(end, Date.now(), id);
    return end;
  });
}

/** Every byte is here: finish in the background and answer straight away. */
export async function completeUpload(id: string) {
  const r = get(id);
  if (!r) return null;
  if (r.status === "uploading") {
    if (r.received !== r.size) throw new OffsetMismatch(r.received);
    const { size } = await stat(/*turbopackIgnore: true*/ partPath(id)).catch(() => ({ size: -1 }));
    if (size !== r.size) {
      // The partial file and our record disagree (e.g. a crash mid-write): carry on from the file.
      const have = Math.max(0, Math.min(size, r.size));
      db.prepare("UPDATE movie_uploads SET received = ?, updated_at = ? WHERE id = ?").run(have, Date.now(), id);
      throw new OffsetMismatch(have);
    }
    db.prepare("UPDATE movie_uploads SET status = 'processing', updated_at = ? WHERE id = ?").run(Date.now(), id);
    void finish(id);
  }
  return info(get(id)!);
}

const finishing = new Set<string>();

async function finish(id: string) {
  if (finishing.has(id)) return;
  finishing.add(id);
  try {
    const r = get(id);
    if (!r || r.status !== "processing") return;
    const exists = db.prepare("SELECT 1 FROM movies WHERE id = ?").get(r.movie_id);
    if (!exists) {
      await rm(/*turbopackIgnore: true*/ partPath(id), { force: true });
      db.prepare("DELETE FROM movie_uploads WHERE id = ?").run(id);
      return;
    }
    const videoId = randomUUID();
    const key = videoKey(videoId);
    await rename(/*turbopackIgnore: true*/ partPath(id), localPath(key));
    // Some MP4s never start in browsers until the index is moved up front.
    const size = (await makeStreamable(localPath(key), r.type)) ?? r.size;
    const type = r.type === "video/quicktime" ? "video/mp4" : r.type;
    transaction(() => {
      db.prepare(
        `INSERT INTO movie_videos (id, movie_id, season, episode, title, name, type, size, duration, width, height, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(videoId, r.movie_id, r.season, r.episode, r.title, r.name, type, size, r.duration, r.width, r.height, Date.now());
      db.prepare("UPDATE movies SET updated_at = ? WHERE id = ?").run(Date.now(), r.movie_id);
      db.prepare("UPDATE movie_uploads SET status = 'done', video_id = ?, updated_at = ? WHERE id = ?").run(videoId, Date.now(), id);
    });
    console.log(`[movies] added ${r.name} (${Math.round(size / 1024 / 1024)} MB)`);
    void store(key, type); // copying a big file to R2 takes a while; it plays from disk meanwhile
  } catch (err) {
    console.error(`[movies] couldn't finish upload ${id}:`, err);
    db.prepare("UPDATE movie_uploads SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(
      "The server couldn't save this video. Try again.",
      Date.now(),
      id,
    );
  } finally {
    finishing.delete(id);
  }
}

export async function cancelUpload(id: string) {
  const r = get(id);
  if (!r) return false;
  if (r.status === "processing") return false; // nearly there; let it finish
  db.prepare("DELETE FROM movie_uploads WHERE id = ?").run(id);
  await rm(/*turbopackIgnore: true*/ partPath(id), { force: true });
  return true;
}

/**
 * On start: finish anything a restart interrupted, and clear out uploads nobody came back
 * to (and stray partial files).
 */
export async function sweepUploads() {
  for (const r of db.prepare("SELECT id FROM movie_uploads WHERE status = 'processing'").all() as { id: string }[]) void finish(r.id);
  const old = db
    .prepare("SELECT id FROM movie_uploads WHERE (status IN ('uploading', 'failed') AND updated_at < ?) OR (status = 'done' AND updated_at < ?)")
    .all(Date.now() - STALE_MS, Date.now() - STALE_MS) as { id: string }[];
  for (const r of old) {
    db.prepare("DELETE FROM movie_uploads WHERE id = ?").run(r.id);
    await rm(/*turbopackIgnore: true*/ partPath(r.id), { force: true });
  }
  const known = new Set((db.prepare("SELECT id FROM movie_uploads").all() as { id: string }[]).map((r) => r.id));
  for (const name of await readdir(/*turbopackIgnore: true*/ UPLOAD_DIR).catch(() => [] as string[])) {
    if (!known.has(name)) await rm(/*turbopackIgnore: true*/ partPath(name), { force: true });
  }
  if (old.length) console.log(`[movies] cleared ${old.length} abandoned uploads`);
}
