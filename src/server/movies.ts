import "server-only";
import { isSuperAdmin } from "./chat";
import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { localPath, remove, store } from "./blobs";
import { db, transaction } from "./db";
import { makeStreamable } from "./media";
import { TooLarge } from "./files";
import type { User } from "@/lib/types";
import { trackWatch } from "./analytics";

/**
 * deChat's own movie library. Titles (movies or series) live in SQLite; every playable
 * video (a movie, or one episode) is a file stored like other media: on disk under
 * DATA_DIR/movies/<videoId>, moved to R2 when it's set up. Posters are either a link
 * (e.g. from TMDB) or an uploaded image at "posters/<movieId>". Each title has two pictures:
 * a portrait poster (cards, the phone hero) and a landscape backdrop (wide cards, the desktop
 * hero), uploaded to "backdrops/<movieId>" or linked.
 *
 * Who can add/edit titles: usernames or emails in DECHAT_MOVIE_ADMINS (comma-separated).
 * In development with that unset, everyone can, so it's easy to try.
 */

db.exec(`
  CREATE TABLE IF NOT EXISTS movies (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL CHECK (kind IN ('movie', 'series')),
    title       TEXT NOT NULL,
    year        INTEGER,
    genre       TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    vj          TEXT NOT NULL DEFAULT '',
    rating      REAL,
    trailer_url TEXT,
    poster_url  TEXT,
    backdrop_url TEXT,
    poster_at   INTEGER,            -- uploaded poster version (ms); null = use poster_url
    tmdb_id     INTEGER,
    published   INTEGER NOT NULL DEFAULT 0,
    created_by  TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS movies_list ON movies(published, kind, updated_at);

  CREATE TABLE IF NOT EXISTS movie_videos (
    id         TEXT PRIMARY KEY,
    movie_id   TEXT NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    season     INTEGER NOT NULL DEFAULT 0,  -- 0 for a movie
    episode    INTEGER NOT NULL DEFAULT 0,
    title      TEXT NOT NULL DEFAULT '',
    name       TEXT NOT NULL,               -- original file name
    type       TEXT NOT NULL,
    size       INTEGER NOT NULL,
    duration   REAL,
    width      INTEGER,
    height     INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS movie_videos_movie ON movie_videos(movie_id, season, episode);

  -- Where each person stopped, so they can pick up again.
  CREATE TABLE IF NOT EXISTS movie_progress (
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    video_id   TEXT NOT NULL REFERENCES movie_videos(id) ON DELETE CASCADE,
    movie_id   TEXT NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    position   REAL NOT NULL,
    duration   REAL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, video_id)
  );
  CREATE INDEX IF NOT EXISTS movie_progress_recent ON movie_progress(user_id, updated_at);
`);

mkdirSync(path.dirname(localPath("movies/x")), { recursive: true });
mkdirSync(path.dirname(localPath("posters/x")), { recursive: true });
mkdirSync(path.dirname(localPath("backdrops/x")), { recursive: true });

export const MOVIE_MAX = 8 * 1024 ** 3; // one video file
export const POSTER_MAX = 5 * 1024 * 1024;
export const VIDEO_TYPES = /^video\/(mp4|webm|quicktime|x-matroska|ogg)$/;
export const POSTER_TYPES = /^image\/(png|jpeg|webp|avif)$/;

export const videoKey = (id: string) => `movies/${id}`;
export const posterKey = (id: string) => `posters/${id}`;
export const backdropKey = (id: string) => `backdrops/${id}`;
export type Picture = "poster" | "backdrop";
const pictureKey = (id: string, which: Picture) => (which === "poster" ? posterKey(id) : backdropKey(id));

// Featured classics: the big picture at the top of Movies.
{
  const cols = db.prepare("PRAGMA table_info(movies)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "featured")) db.exec("ALTER TABLE movies ADD COLUMN featured INTEGER NOT NULL DEFAULT 0");
  // Uploaded landscape picture version (ms); null = use backdrop_url.
  if (!cols.some((c) => c.name === "backdrop_at")) db.exec("ALTER TABLE movies ADD COLUMN backdrop_at INTEGER");
}

/* ------------------------------------------------------------------ */
/* Admins                                                              */
/* ------------------------------------------------------------------ */

export function isMovieAdmin(user: User | null): boolean {
  if (!user) return false;
  if (isSuperAdmin(user.id)) return true;
  const list = (process.env.DECHAT_MOVIE_ADMINS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!list.length) return process.env.NODE_ENV === "development";
  if (list.includes(user.username.toLowerCase())) return true;
  const row = db.prepare("SELECT email FROM users WHERE id = ?").get(user.id) as { email: string | null } | undefined;
  return !!row?.email && list.includes(row.email.toLowerCase());
}

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

type MovieRow = {
  id: string;
  kind: "movie" | "series";
  title: string;
  year: number | null;
  genre: string;
  description: string;
  vj: string;
  rating: number | null;
  trailer_url: string | null;
  poster_url: string | null;
  backdrop_url: string | null;
  poster_at: number | null;
  backdrop_at: number | null;
  tmdb_id: number | null;
  published: number;
  featured?: number;
  created_at: number;
  updated_at: number;
  videos?: number;
  seasons?: number;
  runtime?: number | null;
};

type VideoRow = {
  id: string;
  movie_id: string;
  season: number;
  episode: number;
  title: string;
  name: string;
  type: string;
  size: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  created_at: number;
};

export type MovieVideo = {
  id: string;
  season: number;
  episode: number;
  title: string;
  name: string;
  size: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  url: string;
  /** Where this person stopped (seconds), if they started it. */
  position: number | null;
};

export type Movie = {
  id: string;
  kind: "movie" | "series";
  title: string;
  year: number | null;
  genre: string;
  description: string;
  vj: string;
  rating: number | null;
  trailerUrl: string | null;
  poster: string | null;
  backdrop: string | null;
  posterUrl: string | null;
  /** The landscape picture link (not an upload). */
  backdropUrl: string | null;
  /** True when the landscape picture is an upload. */
  backdropUploaded: boolean;
  tmdbId: number | null;
  published: boolean;
  /** A featured classic: shown big at the top. */
  featured: boolean;
  videos: number;
  seasons: number;
  durationSeconds: number | null;
  updatedAt: number;
};

const posterOf = (id: string, at: number | null, link: string | null) => (at ? `/api/movies/${id}/poster?v=${at}` : link);
const backdropOf = (id: string, at: number | null, link: string | null) => (at ? `/api/movies/${id}/backdrop?v=${at}` : link);
const poster = (r: MovieRow) => posterOf(r.id, r.poster_at, r.poster_url);

function toMovie(r: MovieRow): Movie {
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    year: r.year,
    genre: r.genre,
    description: r.description,
    vj: r.vj,
    rating: r.rating,
    trailerUrl: r.trailer_url,
    poster: poster(r),
    backdrop: backdropOf(r.id, r.backdrop_at, r.backdrop_url) || poster(r),
    posterUrl: r.poster_url,
    backdropUrl: r.backdrop_url,
    backdropUploaded: !!r.backdrop_at,
    tmdbId: r.tmdb_id,
    published: !!r.published,
    featured: !!r.featured,
    videos: r.videos ?? 0,
    seasons: r.seasons ?? 0,
    durationSeconds: r.runtime ?? null,
    updatedAt: r.updated_at,
  };
}

const toVideo = (v: VideoRow, position: number | null = null): MovieVideo => ({
  id: v.id,
  season: v.season,
  episode: v.episode,
  title: v.title,
  name: v.name,
  size: v.size,
  duration: v.duration,
  width: v.width,
  height: v.height,
  url: `/api/movies/stream/${v.id}`,
  position,
});

const SELECT = `
  SELECT m.*,
    (SELECT count(*) FROM movie_videos v WHERE v.movie_id = m.id) AS videos,
    (SELECT count(DISTINCT season) FROM movie_videos v WHERE v.movie_id = m.id AND season > 0) AS seasons,
    (SELECT max(duration) FROM movie_videos v WHERE v.movie_id = m.id) AS runtime
  FROM movies m`;

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

export function listMovies(opts: {
  kind?: "movie" | "series";
  search?: string;
  genre?: string;
  page: number;
  limit: number;
  includeDrafts: boolean;
}) {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (!opts.includeDrafts) where.push("m.published = 1");
  if (opts.kind) {
    where.push("m.kind = ?");
    args.push(opts.kind);
  }
  if (opts.search) {
    where.push("(m.title LIKE ? ESCAPE '\\' OR m.vj LIKE ? ESCAPE '\\')");
    const like = `%${opts.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    args.push(like, like);
  }
  if (opts.genre) {
    where.push("m.genre LIKE ?");
    args.push(`%${opts.genre}%`);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = (db.prepare(`SELECT count(*) AS n FROM movies m ${clause}`).get(...args) as { n: number }).n;
  const rows = db
    .prepare(`${SELECT} ${clause} ORDER BY m.updated_at DESC LIMIT ? OFFSET ?`)
    .all(...args, opts.limit, (opts.page - 1) * opts.limit) as MovieRow[];
  return {
    items: rows.map(toMovie),
    pagination: { page: opts.page, totalPages: Math.max(1, Math.ceil(total / opts.limit)), total },
  };
}

/**
 * The big picture: featured classics (published, with a picture), newest first. None marked
 * yet: the best-rated ones instead, so the top of the page is never empty.
 */
export function featuredMovies(limit = 8) {
  const marked = db
    .prepare(`${SELECT} WHERE m.published = 1 AND m.featured = 1 AND coalesce(m.backdrop_at, m.backdrop_url, m.poster_url, m.poster_at) IS NOT NULL ORDER BY m.updated_at DESC LIMIT ?`)
    .all(limit) as MovieRow[];
  if (marked.length) return marked.map(toMovie);
  return (
    db
      .prepare(
        `${SELECT} WHERE m.published = 1 AND coalesce(m.backdrop_at, m.backdrop_url, m.poster_url, m.poster_at) IS NOT NULL
          ORDER BY coalesce(m.rating, 0) DESC, m.updated_at DESC LIMIT ?`,
      )
      .all(Math.min(limit, 5)) as MovieRow[]
  ).map(toMovie);
}

function row(id: string) {
  return db.prepare(`${SELECT} WHERE m.id = ?`).get(id) as MovieRow | undefined;
}

export function getMovie(id: string, userId: string | null, includeDrafts: boolean) {
  const r = row(id);
  if (!r || (!r.published && !includeDrafts)) return null;
  const videos = db
    .prepare("SELECT * FROM movie_videos WHERE movie_id = ? ORDER BY season, episode, created_at")
    .all(id) as VideoRow[];
  const progress = new Map<string, number>();
  if (userId) {
    for (const p of db.prepare("SELECT video_id, position FROM movie_progress WHERE user_id = ? AND movie_id = ?").all(userId, id) as {
      video_id: string;
      position: number;
    }[])
      progress.set(p.video_id, p.position);
  }
  return { ...toMovie(r), episodes: videos.map((v) => toVideo(v, progress.get(v.id) ?? null)) };
}

/** What this person was watching and didn't finish, newest first. */
export function continueWatching(userId: string, limit = 12) {
  const rows = db
    .prepare(
      `SELECT p.position, p.duration AS seen_duration, v.*, m.title AS movie_title, m.kind, m.poster_url, m.backdrop_url, m.poster_at, m.backdrop_at
       FROM movie_progress p
       JOIN movie_videos v ON v.id = p.video_id
       JOIN movies m ON m.id = p.movie_id AND m.published = 1
       WHERE p.user_id = ? AND p.position > 30 AND (p.duration IS NULL OR p.position < p.duration - 120)
       ORDER BY p.updated_at DESC LIMIT ?`,
    )
    .all(userId, limit * 3) as (VideoRow & {
    position: number;
    seen_duration: number | null;
    movie_title: string;
    kind: "movie" | "series";
    poster_url: string | null;
    backdrop_url: string | null;
    poster_at: number | null;
    backdrop_at: number | null;
  })[];
  const seen = new Set<string>();
  const out = [];
  for (const r of rows) {
    if (seen.has(r.movie_id)) continue; // one entry per title: the latest episode
    seen.add(r.movie_id);
    const img = posterOf(r.movie_id, r.poster_at, r.poster_url);
    out.push({
      movieId: r.movie_id,
      title: r.movie_title,
      kind: r.kind,
      poster: img,
      backdrop: backdropOf(r.movie_id, r.backdrop_at, r.backdrop_url) || img,
      video: toVideo(r, r.position),
      duration: r.duration ?? r.seen_duration,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function getVideo(id: string) {
  return db
    .prepare("SELECT v.*, m.published FROM movie_videos v JOIN movies m ON m.id = v.movie_id WHERE v.id = ?")
    .get(id) as (VideoRow & { published: number }) | undefined;
}

export function getPictureVersion(id: string, which: Picture) {
  const r = db.prepare("SELECT poster_at, backdrop_at FROM movies WHERE id = ?").get(id) as { poster_at: number | null; backdrop_at: number | null } | undefined;
  return (which === "poster" ? r?.poster_at : r?.backdrop_at) ?? null;
}

/* ------------------------------------------------------------------ */
/* Writing                                                             */
/* ------------------------------------------------------------------ */

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);
const url = (v: unknown) => {
  const s = str(v, 1000);
  if (s === undefined) return undefined;
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
};
const num = (v: unknown, min: number, max: number) => {
  if (v === null || v === "") return null;
  const n = Number(v);
  return v === undefined || !Number.isFinite(n) ? undefined : Math.min(max, Math.max(min, n));
};

/** Pull the editable fields out of a request body (undefined = not given). */
export function movieFields(body: Record<string, unknown>) {
  const year = num(body.year, 1880, 2100);
  const rating = num(body.rating, 0, 10);
  const tmdb = num(body.tmdbId, 1, 1e9);
  return {
    kind: body.kind === "series" || body.kind === "movie" ? body.kind : undefined,
    title: str(body.title, 200),
    year: year == null ? year : Math.round(year),
    genre: str(body.genre, 120),
    description: str(body.description, 4000),
    vj: str(body.vj, 80),
    rating: rating == null ? rating : Math.round(rating * 10) / 10,
    trailer_url: url(body.trailerUrl),
    poster_url: url(body.posterUrl),
    backdrop_url: url(body.backdropUrl),
    tmdb_id: tmdb == null ? tmdb : Math.round(tmdb),
    published: typeof body.published === "boolean" ? (body.published ? 1 : 0) : undefined,
    featured: typeof body.featured === "boolean" ? (body.featured ? 1 : 0) : undefined,
  };
}

export function createMovie(user: User, f: ReturnType<typeof movieFields>) {
  const id = randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO movies (id, kind, title, year, genre, description, vj, rating, trailer_url, poster_url, backdrop_url, tmdb_id, published, featured, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    f.kind ?? "movie",
    f.title!,
    f.year ?? null,
    f.genre ?? "",
    f.description ?? "",
    f.vj ?? "",
    f.rating ?? null,
    f.trailer_url ?? null,
    f.poster_url ?? null,
    f.backdrop_url ?? null,
    f.tmdb_id ?? null,
    f.published ?? 0,
    f.featured ?? 0,
    user.id,
    now,
    now,
  );
  return id;
}

export function updateMovie(id: string, f: ReturnType<typeof movieFields>) {
  const sets: string[] = [];
  const args: (string | number | null)[] = [];
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined) continue;
    if (k === "title" && !v) continue;
    sets.push(`${k} = ?`);
    args.push(v as string | number | null);
  }
  if (!sets.length) return !!row(id);
  sets.push("updated_at = ?");
  args.push(Date.now());
  return db.prepare(`UPDATE movies SET ${sets.join(", ")} WHERE id = ?`).run(...args, id).changes > 0;
}

export async function deleteMovie(id: string) {
  const r = row(id);
  if (!r) return false;
  const videos = db.prepare("SELECT id FROM movie_videos WHERE movie_id = ?").all(id) as { id: string }[];
  db.prepare("DELETE FROM movies WHERE id = ?").run(id);
  for (const v of videos) await remove(videoKey(v.id));
  if (r.poster_at) await remove(posterKey(id));
  if (r.backdrop_at) await remove(backdropKey(id));
  return true;
}

export async function deleteVideo(movieId: string, videoId: string) {
  const ok = db.prepare("DELETE FROM movie_videos WHERE id = ? AND movie_id = ?").run(videoId, movieId).changes > 0;
  if (ok) {
    db.prepare("UPDATE movies SET updated_at = ? WHERE id = ?").run(Date.now(), movieId);
    await remove(videoKey(videoId));
  }
  return ok;
}

export function updateVideo(movieId: string, videoId: string, f: { season?: number; episode?: number; title?: string }) {
  const sets: string[] = [];
  const args: (string | number)[] = [];
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined) continue;
    sets.push(`${k} = ?`);
    args.push(v);
  }
  if (!sets.length) return false;
  return db.prepare(`UPDATE movie_videos SET ${sets.join(", ")} WHERE id = ? AND movie_id = ?`).run(...args, videoId, movieId).changes > 0;
}

/** Stream a request body to disk at `key`, capped at `max` bytes. Returns the size. */
async function saveBody(body: ReadableStream<Uint8Array>, key: string, max: number) {
  let size = 0;
  const cap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      cb(size > max ? new TooLarge() : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(body as never), cap, createWriteStream(/*turbopackIgnore: true*/ localPath(key), { flags: "w" }));
  } catch (err) {
    await rm(/*turbopackIgnore: true*/ localPath(key), { force: true });
    throw err;
  }
  if (!size) {
    await rm(/*turbopackIgnore: true*/ localPath(key), { force: true });
    throw new Error("Empty file");
  }
  return size;
}

/** Save an uploaded picture (portrait poster or landscape backdrop); returns its URL. */
export async function setPicture(movieId: string, which: Picture, body: ReadableStream<Uint8Array>, type: string) {
  if (!row(movieId)) return null;
  const key = pictureKey(movieId, which);
  await saveBody(body, key, POSTER_MAX);
  const v = Date.now();
  db.prepare(`UPDATE movies SET ${which}_at = ?, updated_at = ? WHERE id = ?`).run(v, v, movieId);
  await store(key, type);
  return `/api/movies/${movieId}/${which}?v=${v}`;
}

/** Back to the picture link. */
export async function clearPicture(movieId: string, which: Picture) {
  db.prepare(`UPDATE movies SET ${which}_at = NULL, updated_at = ? WHERE id = ?`).run(Date.now(), movieId);
  await remove(pictureKey(movieId, which));
}

export function saveProgress(userId: string, videoId: string, position: number, duration: number | null) {
  const v = getVideo(videoId);
  if (!v) return false;
  const before = db.prepare("SELECT position, updated_at FROM movie_progress WHERE user_id = ? AND video_id = ?").get(userId, videoId) as
    | { position: number; updated_at: number }
    | undefined;
  // A "play" = starting a video, or coming back to it after a 6-hour break.
  const firstPlay = !before || Date.now() - before.updated_at > 6 * 3600_000;
  trackWatch(userId, v.movie_id, videoId, before && !firstPlay ? before.position : null, position, firstPlay);
  db.prepare(
    `INSERT INTO movie_progress (user_id, video_id, movie_id, position, duration, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, video_id) DO UPDATE SET position = excluded.position, duration = excluded.duration, updated_at = excluded.updated_at`,
  ).run(userId, videoId, v.movie_id, position, duration, Date.now());
  // Learn the runtime from the first person who plays it, if the uploader's browser couldn't.
  if (duration && !v.duration) db.prepare("UPDATE movie_videos SET duration = ? WHERE id = ?").run(duration, videoId);
  return true;
}

/** Is the file still on this machine (vs. moved to R2)? And how big is it now. */
export async function diskSize(key: string) {
  if (!existsSync(localPath(key))) return null;
  return (await stat(/*turbopackIgnore: true*/ localPath(key))).size;
}
