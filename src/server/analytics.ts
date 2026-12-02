import "server-only";
import { createHash } from "node:crypto";
import { statSync, statfsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { DATA_DIR, db } from "./db";
import { CALL_PREFIX, NOTE_PREFIX } from "@/lib/types";

/**
 * deChat analytics & monitoring — first-party, on our own database, no third party.
 *
 * What it records (never message content — chats are end-to-end encrypted and stay that way):
 *  - an_hits     who was active in which hour (one row per person per hour), and on what device
 *  - an_seen     when each person was last active
 *  - an_events   feature use the database doesn't already keep (calls, Duets, races, logins, …)
 *  - an_watch    movie watch time, per person per video per day (from player progress)
 *  - an_errors   server errors, background-job failures and errors in people's browsers
 *  - an_vitals   real-user page speed (Core Web Vitals) from people's phones
 *  - an_system   a health sample every minute (memory, CPU, event-loop lag, people online)
 *
 * Everything else (accounts, messages, stories, circle, movies) is read from the app's own tables.
 * Days and hours are Kampala time (UTC+3, no daylight saving).
 */

const KAMPALA_MS = 3 * 3600_000;
const HOUR = 3600_000;
const DAY = 86_400_000;

db.exec(`
  CREATE TABLE IF NOT EXISTS an_hits (
    user_id TEXT NOT NULL,
    hour    INTEGER NOT NULL,            -- ms / 3600000 (UTC hour index)
    device  TEXT NOT NULL DEFAULT 'other',
    PRIMARY KEY (user_id, hour)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS an_hits_hour ON an_hits(hour);

  CREATE TABLE IF NOT EXISTS an_seen (
    user_id TEXT PRIMARY KEY,
    last_at INTEGER NOT NULL,
    device  TEXT NOT NULL DEFAULT 'other'
  );

  CREATE TABLE IF NOT EXISTS an_events (
    at      INTEGER NOT NULL,
    user_id TEXT,
    feature TEXT NOT NULL,
    action  TEXT NOT NULL DEFAULT '',
    value   REAL,
    meta    TEXT
  );
  CREATE INDEX IF NOT EXISTS an_events_feature ON an_events(feature, at);
  CREATE INDEX IF NOT EXISTS an_events_at ON an_events(at);

  CREATE TABLE IF NOT EXISTS an_watch (
    day      TEXT NOT NULL,              -- YYYY-MM-DD, Kampala
    user_id  TEXT NOT NULL,
    movie_id TEXT NOT NULL,
    video_id TEXT NOT NULL,
    seconds  REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (day, user_id, video_id)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS an_watch_movie ON an_watch(movie_id, day);

  CREATE TABLE IF NOT EXISTS an_errors (
    id          INTEGER PRIMARY KEY,
    at          INTEGER NOT NULL,
    source      TEXT NOT NULL,           -- server | job | client
    fingerprint TEXT NOT NULL,
    message     TEXT NOT NULL,
    stack       TEXT,
    route       TEXT,
    user_id     TEXT,
    ua          TEXT,
    release     TEXT
  );
  CREATE INDEX IF NOT EXISTS an_errors_at ON an_errors(at);
  CREATE INDEX IF NOT EXISTS an_errors_fp ON an_errors(fingerprint, at);

  CREATE TABLE IF NOT EXISTS an_vitals (
    at     INTEGER NOT NULL,
    name   TEXT NOT NULL,
    value  REAL NOT NULL,
    rating TEXT NOT NULL,
    route  TEXT,
    device TEXT
  );
  CREATE INDEX IF NOT EXISTS an_vitals_name ON an_vitals(name, at);

  CREATE TABLE IF NOT EXISTS an_system (
    at      INTEGER PRIMARY KEY,
    rss     REAL, heap REAL, cpu REAL, load1 REAL, lag REAL, online INTEGER
  );

  -- The reports count messages by time across all chats.
  CREATE INDEX IF NOT EXISTS messages_time ON messages(created_at);
  CREATE INDEX IF NOT EXISTS users_created ON users(created_at);
  CREATE INDEX IF NOT EXISTS messages_sender ON messages(sender_id, created_at);
`);

/* ------------------------------------------------------------------ */
/* Recording                                                           */
/* ------------------------------------------------------------------ */

export const RELEASE = path.basename(process.cwd());

export function deviceOf(ua: string | null | undefined): string {
  if (!ua) return "other";
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Android/i.test(ua)) return "android";
  if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return "desktop";
  return "other";
}

const touched = new Map<string, number>(); // user → last hour written
const seenAt = new Map<string, number>();
const hit = db.prepare("INSERT OR IGNORE INTO an_hits (user_id, hour, device) VALUES (?, ?, ?)");
const seen = db.prepare(
  "INSERT INTO an_seen (user_id, last_at, device) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET last_at = excluded.last_at, device = excluded.device",
);

/** Someone used the app (called on every signed-in request; writes at most once per hour / 5 min). */
export function touch(userId: string, ua: string | null | undefined) {
  const now = Date.now();
  const hour = Math.floor(now / HOUR);
  try {
    if (touched.get(userId) !== hour) {
      touched.set(userId, hour);
      hit.run(userId, hour, deviceOf(ua));
    }
    if (now - (seenAt.get(userId) ?? 0) > 5 * 60_000) {
      seenAt.set(userId, now);
      seen.run(userId, now, deviceOf(ua));
    }
  } catch {
    // Analytics must never break a request.
  }
}

const addEvent = db.prepare("INSERT INTO an_events (at, user_id, feature, action, value, meta) VALUES (?, ?, ?, ?, ?, ?)");

/** A feature was used. `value` is a number worth summing (seconds, …); `meta` a few details. */
export function track(userId: string | null, feature: string, action = "", value: number | null = null, meta?: Record<string, unknown>) {
  try {
    addEvent.run(Date.now(), userId, feature, action, value, meta ? JSON.stringify(meta).slice(0, 500) : null);
  } catch {}
}

/** Movie progress came in: count the seconds actually watched since the last save. */
export function trackWatch(userId: string, movieId: string, videoId: string, prevPosition: number | null, position: number, firstPlay: boolean) {
  try {
    if (firstPlay) track(userId, "movies", "play", null, { movieId, videoId });
    const delta = prevPosition == null ? 0 : position - prevPosition;
    // Normal playback saves every ~10 s; a jump (seek) or a long gap isn't watch time.
    if (delta <= 0 || delta > 90) return;
    db.prepare(
      `INSERT INTO an_watch (day, user_id, movie_id, video_id, seconds) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (day, user_id, video_id) DO UPDATE SET seconds = seconds + excluded.seconds`,
    ).run(dayKey(Date.now()), userId, movieId, videoId, delta);
  } catch {}
}

/* Errors ------------------------------------------------------------- */

/** Same problem → same fingerprint, whatever the ids, numbers or URLs in the message. */
function normalise(message: string) {
  return message
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/\b[0-9a-f]{16,}\b/gi, "<hex>")
    .replace(/\d+(\.\d+)?/g, "<n>")
    .slice(0, 300);
}
function topFrame(stack: string | null | undefined) {
  const line = stack?.split("\n").find((l) => /^\s*at\s/.test(l) && !/node_modules|node:internal/.test(l));
  return line ? line.replace(/:\d+:\d+\)?$/, "").replace(/\?[^\s)]*/, "").trim() : "";
}
const fingerprintOf = (source: string, message: string, stack?: string | null) =>
  createHash("sha1").update(`${source}|${normalise(message)}|${topFrame(stack)}`).digest("hex").slice(0, 16);

// A flood (a loop throwing) must not fill the disk: at most 120 recorded errors a minute.
let windowStart = 0;
let windowCount = 0;
const addError = db.prepare(
  "INSERT INTO an_errors (at, source, fingerprint, message, stack, route, user_id, ua, release) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
);

export function recordError(e: {
  source: "server" | "job" | "client";
  message: string;
  stack?: string | null;
  route?: string | null;
  userId?: string | null;
  ua?: string | null;
}) {
  const now = Date.now();
  if (now - windowStart > 60_000) {
    windowStart = now;
    windowCount = 0;
  }
  if (++windowCount > 120) return;
  try {
    const message = (e.message || "Unknown error").slice(0, 1000);
    addError.run(
      now,
      e.source,
      fingerprintOf(e.source, message, e.stack),
      message,
      e.stack?.slice(0, 4000) ?? null,
      e.route?.slice(0, 300) ?? null,
      e.userId ?? null,
      e.ua?.slice(0, 300) ?? null,
      RELEASE,
    );
  } catch {}
}

export function recordVital(v: { name: string; value: number; rating: string; route?: string | null; device?: string | null }) {
  try {
    db.prepare("INSERT INTO an_vitals (at, name, value, rating, route, device) VALUES (?, ?, ?, ?, ?, ?)").run(
      Date.now(),
      v.name,
      v.value,
      v.rating,
      v.route?.slice(0, 200) ?? null,
      v.device ?? null,
    );
  } catch {}
}

/**
 * Background jobs log their failures as console.error("[tag] …", err). Record those too,
 * so a failing nightly backup or AI reply shows up on the dashboard, not just in the log.
 */
function captureConsole() {
  const original = console.error.bind(console);
  let inside = false;
  console.error = (...args: unknown[]) => {
    original(...args);
    if (inside) return;
    inside = true;
    try {
      const err = args.find((a): a is Error => a instanceof Error);
      const text = args
        .map((a) => (a instanceof Error ? a.message : typeof a === "string" ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })()))
        .join(" ")
        .trim();
      // Only tagged app logs ("[stories] sweep failed: …") and real Errors; not React dev noise.
      if (/^\[[\w\s-]+\]/.test(text) || err) {
        const route = /^\[([\w\s-]+)\]/.exec(text)?.[1] ?? null;
        recordError({ source: "job", message: text, stack: err?.stack, route: route && `job:${route}` });
      }
    } finally {
      inside = false;
    }
  };
}

/* System health ------------------------------------------------------ */

const loop = monitorEventLoopDelay({ resolution: 20 });
let lastCpu = process.cpuUsage();
let lastCpuAt = Date.now();

function sample(online: number) {
  const now = Date.now();
  const cpu = process.cpuUsage(lastCpu);
  const cpuPct = ((cpu.user + cpu.system) / 1000 / Math.max(1, now - lastCpuAt)) * 100;
  lastCpu = process.cpuUsage();
  lastCpuAt = now;
  const mem = process.memoryUsage();
  const lag = loop.percentile(99) / 1e6;
  loop.reset();
  return { at: now, rss: mem.rss, heap: mem.heapUsed, cpu: cpuPct, load1: os.loadavg()[0], lag, online };
}

let started = false;
/** Start the minute-by-minute health samples, error capture and the retention sweep (once). */
export function startMonitoring(onlineCount: () => number) {
  const g = globalThis as unknown as { __dechatMonitoring?: boolean };
  if (started || g.__dechatMonitoring) return;
  started = g.__dechatMonitoring = true;
  loop.enable();
  captureConsole();
  process.on("uncaughtExceptionMonitor", (err) => recordError({ source: "server", message: `Uncaught: ${err.message}`, stack: err.stack }));
  const put = db.prepare("INSERT OR REPLACE INTO an_system (at, rss, heap, cpu, load1, lag, online) VALUES (?, ?, ?, ?, ?, ?, ?)");
  setInterval(() => {
    try {
      const s = sample(onlineCount());
      put.run(s.at, s.rss, s.heap, s.cpu, s.load1, s.lag, s.online);
    } catch {}
  }, 60_000).unref?.();
  // Keep it bounded: detail goes, the long-term picture stays.
  const sweep = () => {
    try {
      const now = Date.now();
      db.prepare("DELETE FROM an_system WHERE at < ?").run(now - 14 * DAY);
      db.prepare("DELETE FROM an_errors WHERE at < ?").run(now - 60 * DAY);
      db.prepare("DELETE FROM an_vitals WHERE at < ?").run(now - 60 * DAY);
      db.prepare("DELETE FROM an_events WHERE at < ?").run(now - 400 * DAY);
      db.prepare("DELETE FROM an_hits WHERE hour < ?").run(Math.floor((now - 400 * DAY) / HOUR));
    } catch {}
  };
  setTimeout(sweep, 60_000).unref?.();
  setInterval(sweep, 6 * HOUR).unref?.();
}

/* ------------------------------------------------------------------ */
/* Reporting                                                           */
/* ------------------------------------------------------------------ */

export const RANGES = { "24h": 1, "7d": 7, "30d": 30, "90d": 90 } as const;
export type RangeKey = keyof typeof RANGES;

const dayKey = (ms: number) => new Date(ms + KAMPALA_MS).toISOString().slice(0, 10);
/** Start (ms, UTC) of the Kampala day containing ms. */
const dayStart = (ms: number) => Math.floor((ms + KAMPALA_MS) / DAY) * DAY - KAMPALA_MS;

type Num = { n: number };
const all = <T>(sql: string, ...p: (string | number | null)[]) => db.prepare(sql).all(...p) as T[];
const one = <T>(sql: string, ...p: (string | number | null)[]) => db.prepare(sql).get(...p) as T;
const count = (sql: string, ...p: (string | number | null)[]) => (one<Num>(sql, ...p)?.n ?? 0);

/** A time window split into equal buckets (hours for 24 h, days otherwise). */
type Window = { from: number; to: number; step: number; n: number };
function windowFor(range: RangeKey, now = Date.now()): { cur: Window; prev: Window } {
  // The current window ends with a period still running (this hour / today). Compare like with
  // like: the previous window is cut at the same point, so "change" isn't biased downwards.
  if (range === "24h") {
    const to = (Math.floor(now / HOUR) + 1) * HOUR;
    const cur = { from: to - 24 * HOUR, to, step: HOUR, n: 24 };
    return { cur, prev: { ...cur, from: cur.from - 24 * HOUR, to: now - 24 * HOUR } };
  }
  const days = RANGES[range];
  const to = dayStart(now) + DAY;
  const cur = { from: to - days * DAY, to, step: DAY, n: days };
  const span = days * DAY;
  return { cur, prev: { ...cur, from: cur.from - span, to: now - span } };
}

/** Rows of { b: bucket index, n } → a dense array. `col` is the ms timestamp expression. */
function series(w: Window, table: string, col: string, where = "1", value = "count(*)", ...p: (string | number)[]) {
  const rows = all<{ b: number; n: number }>(
    `SELECT CAST((${col} - ?) / ? AS INTEGER) AS b, ${value} AS n FROM ${table} WHERE ${col} >= ? AND ${col} < ? AND (${where}) GROUP BY b`,
    w.from,
    w.step,
    w.from,
    w.to,
    ...p,
  );
  const out = new Array<number>(w.n).fill(0);
  for (const r of rows) if (r.b >= 0 && r.b < w.n) out[r.b] = r.n ?? 0;
  return out;
}
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

/** Who did something when: activity pings, messages sent, movie progress. */
const ACTIVITY = `
  SELECT user_id, hour * 3600000 AS at FROM an_hits
  UNION ALL SELECT sender_id AS user_id, created_at AS at FROM messages
  UNION ALL SELECT user_id, updated_at AS at FROM movie_progress
`;
const activeUsers = (from: number, to: number) =>
  count(`SELECT count(DISTINCT user_id) AS n FROM (${ACTIVITY}) WHERE at >= ? AND at < ?`, from, to);

/** Message kinds, as SQL conditions on messages m (LEFT JOIN files f). */
const MSG_TEXT = `m.file_id IS NULL AND m.sticker IS NULL AND m.text NOT LIKE '${CALL_PREFIX}%' AND m.text NOT LIKE '${NOTE_PREFIX}%'`;

type Feature = { key: string; label: string; group: string; uses: number; users: number; prevUses: number; spark: number[] };

function features(cur: Window, prev: Window): Feature[] {
  const out: Feature[] = [];
  const msgs = "messages m LEFT JOIN files f ON f.id = m.file_id";
  const add = (key: string, label: string, group: string, table: string, col: string, where: string, userCol: string) => {
    const spark = series(cur, table, col, where);
    const users = count(`SELECT count(DISTINCT ${userCol}) AS n FROM ${table} WHERE ${col} >= ? AND ${col} < ? AND (${where})`, cur.from, cur.to);
    const prevUses = count(`SELECT count(*) AS n FROM ${table} WHERE ${col} >= ? AND ${col} < ? AND (${where})`, prev.from, prev.to);
    out.push({ key, label, group, uses: sum(spark), users, prevUses, spark });
  };
  const ev = (key: string, label: string, group: string, feature: string, action?: string) =>
    add(key, label, group, "an_events", "at", `feature = '${feature}'${action ? ` AND action = '${action}'` : ""}`, "user_id");

  add("text", "Text messages", "Chat", msgs, "m.created_at", MSG_TEXT, "m.sender_id");
  add("photo", "Photos & videos", "Chat", msgs, "m.created_at", "f.type LIKE 'image/%' OR f.type LIKE 'video/%'", "m.sender_id");
  add("voice", "Voice notes", "Chat", msgs, "m.created_at", "f.type LIKE 'audio/%'", "m.sender_id");
  add("doc", "Documents", "Chat", msgs, "m.created_at", "f.id IS NOT NULL AND f.type NOT LIKE 'image/%' AND f.type NOT LIKE 'video/%' AND f.type NOT LIKE 'audio/%'", "m.sender_id");
  add("sticker", "Stickers & GIFs", "Chat", msgs, "m.created_at", "m.sticker IS NOT NULL", "m.sender_id");
  add("reply", "Swipe replies", "Chat", msgs, "m.created_at", "m.reply_to IS NOT NULL", "m.sender_id");
  ev("msg_delete", "Messages deleted", "Chat", "message");
  ev("call_voice", "Voice calls", "Calls", "call", "voice");
  ev("call_video", "Video calls", "Calls", "call", "video");
  ev("story", "Stories posted", "Stories", "story", "post");
  ev("story_view", "Stories viewed", "Stories", "story", "view");
  ev("duet_audio", "Duet: music", "Duet", "duet", "audio");
  ev("duet_video", "Duet: videos", "Duet", "duet", "video");
  ev("duet_youtube", "Duet: YouTube", "Duet", "duet", "youtube");
  ev("duet_movie", "Duet: movies", "Duet", "duet", "movie");
  ev("duet_react", "Duet reactions", "Duet", "duet", "react");
  ev("movie_play", "Movie plays", "Movies", "movies", "play");
  ev("race", "Trap Race games", "Games", "race", "start");
  add("circle", "Circle requests", "People", "circle", "created_at", "1", "requester_id");
  add("standin", "AI stand-in replies", "AI", "messages", "created_at", "by_ai = 1", "sender_id");
  return out;
}

/** Weekly cohorts: of the people who joined in week c, the share active in week c + k. */
function retention(now: number) {
  const WEEK = 7 * DAY;
  // Weeks start Monday 00:00 Kampala.
  const k = new Date(dayStart(now) + KAMPALA_MS);
  const monday = dayStart(now) - ((k.getUTCDay() + 6) % 7) * DAY;
  const first = monday - 7 * WEEK;
  const users = all<{ id: string; created_at: number }>("SELECT id, created_at FROM users WHERE created_at >= ?", first);
  if (!users.length) return [];
  const pairs = all<{ user_id: string; w: number }>(
    `SELECT DISTINCT user_id, CAST((at - ?) / ? AS INTEGER) AS w FROM (${ACTIVITY}) WHERE at >= ?`,
    first,
    WEEK,
    first,
  );
  const activeIn = new Map<string, Set<number>>();
  for (const p of pairs) {
    let s = activeIn.get(p.user_id);
    if (!s) activeIn.set(p.user_id, (s = new Set()));
    s.add(p.w);
  }
  const cohorts: { start: number; size: number; weeks: (number | null)[] }[] = [];
  for (let c = 0; c < 8; c++) {
    const members = users.filter((u) => Math.floor((u.created_at - first) / WEEK) === c);
    const weeks: (number | null)[] = [];
    for (let w = 0; w < 8 - c; w++) {
      const n = members.filter((u) => activeIn.get(u.id)?.has(c + w)).length;
      weeks.push(members.length ? n / members.length : null);
    }
    cohorts.push({ start: first + c * WEEK, size: members.length, weeks });
  }
  return cohorts;
}

/** Active people by weekday × hour of day (Kampala), as distinct person-hours. */
function heatmap(w: Window) {
  const rows = all<{ user_id: string; h: number }>(`SELECT DISTINCT user_id, CAST(at / 3600000 AS INTEGER) AS h FROM (${ACTIVITY}) WHERE at >= ? AND at < ?`, w.from, w.to);
  const grid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const r of rows) {
    const d = new Date(r.h * HOUR + KAMPALA_MS);
    grid[(d.getUTCDay() + 6) % 7][d.getUTCHours()]++;
  }
  return grid;
}

function movies(cur: Window, prev: Window) {
  const fromDay = dayKey(cur.from);
  const toDay = dayKey(cur.to - 1);
  const top = all<{ id: string; title: string; kind: string; genre: string; year: number | null; seconds: number; viewers: number }>(
    `SELECT m.id, m.title, m.kind, m.genre, m.year, sum(w.seconds) AS seconds, count(DISTINCT w.user_id) AS viewers
     FROM an_watch w JOIN movies m ON m.id = w.movie_id
     WHERE w.day >= ? AND w.day <= ? GROUP BY m.id ORDER BY seconds DESC LIMIT 12`,
    fromDay,
    toDay,
  );
  const plays = new Map(
    all<{ movie_id: string; n: number }>(
      "SELECT json_extract(meta, '$.movieId') AS movie_id, count(*) AS n FROM an_events WHERE feature = 'movies' AND action = 'play' AND at >= ? AND at < ? GROUP BY movie_id",
      cur.from,
      cur.to,
    ).map((r) => [r.movie_id, r.n]),
  );
  const completions = new Map(
    all<{ movie_id: string; n: number }>(
      "SELECT movie_id, count(*) AS n FROM movie_progress WHERE duration > 0 AND position >= duration - 120 AND updated_at >= ? AND updated_at < ? GROUP BY movie_id",
      cur.from,
      cur.to,
    ).map((r) => [r.movie_id, r.n]),
  );
  // All-time reach from saved progress (covers viewing from before watch time was measured).
  const reach = all<{ id: string; title: string; kind: string; viewers: number; finished: number }>(
    `SELECT m.id, m.title, m.kind, count(DISTINCT p.user_id) AS viewers,
            count(DISTINCT CASE WHEN p.duration > 0 AND p.position >= p.duration - 120 THEN p.user_id || p.video_id END) AS finished
     FROM movie_progress p JOIN movies m ON m.id = p.movie_id GROUP BY m.id ORDER BY viewers DESC LIMIT 12`,
  );
  const genreRows = all<{ genre: string; seconds: number }>(
    "SELECT m.genre, sum(w.seconds) AS seconds FROM an_watch w JOIN movies m ON m.id = w.movie_id WHERE w.day >= ? AND w.day <= ? GROUP BY m.id",
    fromDay,
    toDay,
  );
  const byGenre = new Map<string, number>();
  for (const r of genreRows)
    for (const g of (r.genre || "Other").split(",").map((x) => x.trim()).filter(Boolean)) byGenre.set(g, (byGenre.get(g) ?? 0) + r.seconds);

  // Watch minutes per bucket: an_watch is per day, so for 24 h it's one bucket of "today".
  const watchRows = all<{ day: string; s: number }>("SELECT day, sum(seconds) AS s FROM an_watch WHERE day >= ? AND day <= ? GROUP BY day", fromDay, toDay);
  const watch = new Array<number>(cur.n).fill(0);
  if (cur.step === DAY) for (const r of watchRows) {
    const b = Math.round((Date.parse(`${r.day}T00:00:00Z`) - KAMPALA_MS - cur.from) / DAY);
    if (b >= 0 && b < cur.n) watch[b] = r.s / 60;
  }
  const prevSeconds = count("SELECT sum(seconds) AS n FROM an_watch WHERE day >= ? AND day <= ?", dayKey(prev.from), dayKey(prev.to - 1));
  return {
    top: top.map((t) => ({
      id: t.id,
      title: t.title,
      kind: t.kind,
      year: t.year,
      minutes: t.seconds / 60,
      viewers: t.viewers,
      plays: plays.get(t.id) ?? 0,
      completions: completions.get(t.id) ?? 0,
    })),
    reach,
    byGenre: [...byGenre].map(([genre, s]) => ({ genre, minutes: s / 60 })).sort((a, b) => b.minutes - a.minutes).slice(0, 10),
    watchMinutes: watch,
    totalMinutes: sum(watchRows.map((r) => r.s)) / 60,
    prevMinutes: prevSeconds / 60,
    viewers: count("SELECT count(DISTINCT user_id) AS n FROM an_watch WHERE day >= ? AND day <= ?", fromDay, toDay),
    library: one<{ titles: number; videos: number }>(
      "SELECT (SELECT count(*) FROM movies WHERE published = 1) AS titles, (SELECT count(*) FROM movie_videos) AS videos",
    ),
  };
}

function errors(cur: Window, prev: Window) {
  const issues = all<{
    fingerprint: string;
    source: string;
    message: string;
    route: string | null;
    count: number;
    users: number;
    first_at: number;
    last_at: number;
    stack: string | null;
    release: string | null;
  }>(
    `SELECT fingerprint, source, max(message) AS message, max(route) AS route, count(*) AS count,
            count(DISTINCT user_id) AS users, min(at) AS first_at, max(at) AS last_at,
            (SELECT stack FROM an_errors e2 WHERE e2.fingerprint = e.fingerprint ORDER BY at DESC LIMIT 1) AS stack,
            (SELECT release FROM an_errors e3 WHERE e3.fingerprint = e.fingerprint ORDER BY at DESC LIMIT 1) AS release
     FROM an_errors e WHERE at >= ? AND at < ? GROUP BY fingerprint ORDER BY count DESC LIMIT 50`,
    cur.from,
    cur.to,
  );
  // First ever seen (not just in this window): is it new?
  const firstEver = new Map(
    all<{ fingerprint: string; at: number }>("SELECT fingerprint, min(at) AS at FROM an_errors GROUP BY fingerprint").map((r) => [r.fingerprint, r.at]),
  );
  return {
    server: series(cur, "an_errors", "at", "source = 'server'"),
    job: series(cur, "an_errors", "at", "source = 'job'"),
    client: series(cur, "an_errors", "at", "source = 'client'"),
    total: count("SELECT count(*) AS n FROM an_errors WHERE at >= ? AND at < ?", cur.from, cur.to),
    prevTotal: count("SELECT count(*) AS n FROM an_errors WHERE at >= ? AND at < ?", prev.from, prev.to),
    affected: count("SELECT count(DISTINCT user_id) AS n FROM an_errors WHERE at >= ? AND at < ? AND user_id IS NOT NULL", cur.from, cur.to),
    issues: issues.map((i) => ({
      ...i,
      firstSeen: firstEver.get(i.fingerprint) ?? i.first_at,
      spark: series(cur, "an_errors", "at", "fingerprint = ?", "count(*)", i.fingerprint),
    })),
  };
}

/** p75 and the good / needs-improvement / poor split for each Core Web Vital. */
function vitals(cur: Window) {
  const names = ["LCP", "INP", "CLS", "FCP", "TTFB"];
  return names.map((name) => {
    const values = all<{ value: number; rating: string }>("SELECT value, rating FROM an_vitals WHERE name = ? AND at >= ? AND at < ? ORDER BY value", name, cur.from, cur.to);
    const n = values.length;
    const p = (q: number) => (n ? values[Math.min(n - 1, Math.floor(q * n))].value : null);
    const by = (r: string) => values.filter((v) => v.rating === r).length;
    return { name, n, p50: p(0.5), p75: p(0.75), p95: p(0.95), good: by("good"), ni: by("needs-improvement"), poor: by("poor") };
  });
}

async function system() {
  const mem = process.memoryUsage();
  const size = (f: string) => {
    try {
      return statSync(/*turbopackIgnore: true*/ f).size;
    } catch {
      return 0;
    }
  };
  const dbFile = path.join(/*turbopackIgnore: true*/ DATA_DIR, "dechat.db");
  let disk: { free: number; total: number } | null = null;
  try {
    const s = statfsSync(/*turbopackIgnore: true*/ DATA_DIR);
    disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch {}
  const samples = all<{ at: number; rss: number; heap: number; cpu: number; load1: number; lag: number; online: number }>(
    // 5-minute points (averages; worst lag and most people online in each), readable at a glance.
    `SELECT (at / 300000) * 300000 AS at, avg(rss) AS rss, avg(heap) AS heap, avg(cpu) AS cpu, avg(load1) AS load1,
            max(lag) AS lag, max(online) AS online
     FROM an_system WHERE at >= ? GROUP BY at / 300000 ORDER BY at`,
    Date.now() - DAY,
  );
  return {
    release: RELEASE,
    node: process.version,
    uptime: process.uptime(),
    hostUptime: os.uptime(),
    rss: mem.rss,
    heapUsed: mem.heapUsed,
    heapTotal: mem.heapTotal,
    memTotal: os.totalmem(),
    memFree: os.freemem(),
    cores: os.cpus().length,
    load: os.loadavg(),
    dbBytes: size(dbFile) + size(`${dbFile}-wal`),
    disk,
    samples,
  };
}

function people(onlineIds: Set<string>) {
  const rows = all<{
    id: string;
    name: string;
    username: string;
    avatar: number | null;
    created_at: number;
    google: number;
    phone: number;
    last_at: number | null;
    device: string | null;
    messages: number;
  }>(
    `SELECT u.id, u.name, u.username, u.avatar, u.created_at, (u.google_sub IS NOT NULL) AS google, (u.phone IS NOT NULL) AS phone,
            s.last_at, s.device, coalesce(c.n, 0) AS messages
     FROM users u LEFT JOIN an_seen s ON s.user_id = u.id
     LEFT JOIN (SELECT sender_id, count(*) AS n FROM messages GROUP BY sender_id) c ON c.sender_id = u.id
     ORDER BY u.created_at DESC LIMIT 200`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    username: r.username,
    avatar: r.avatar,
    createdAt: r.created_at,
    method: r.google ? "Google" : "Password",
    phoneVerified: !!r.phone,
    lastActive: r.last_at,
    device: r.device ?? "unknown",
    messages: r.messages,
    online: onlineIds.has(r.id),
  }));
}

export async function report(range: RangeKey, onlineIds: string[]) {
  const now = Date.now();
  const { cur, prev } = windowFor(range, now);
  const online = new Set(onlineIds);

  const signups = series(cur, "users", "created_at");
  const msgSeries = series(cur, "messages m LEFT JOIN files f ON f.id = m.file_id", "m.created_at", `m.text NOT LIKE '${CALL_PREFIX}%' AND m.text NOT LIKE '${NOTE_PREFIX}%'`);
  // Active people per bucket.
  const activeRows = all<{ b: number; n: number }>(
    `SELECT CAST((at - ?) / ? AS INTEGER) AS b, count(DISTINCT user_id) AS n FROM (${ACTIVITY}) WHERE at >= ? AND at < ? GROUP BY b`,
    cur.from,
    cur.step,
    cur.from,
    cur.to,
  );
  const active = new Array<number>(cur.n).fill(0);
  for (const r of activeRows) if (r.b >= 0 && r.b < cur.n) active[r.b] = r.n;
  const callMinutes = series(cur, "an_events", "at", "feature = 'call' AND value IS NOT NULL", "sum(value) / 60.0");
  const calls = series(cur, "an_events", "at", "feature = 'call'");
  const mv = movies(cur, prev);
  const err = errors(cur, prev);

  const totalUsers = count("SELECT count(*) AS n FROM users");
  const newUsers = sum(signups);
  const prevNew = count("SELECT count(*) AS n FROM users WHERE created_at >= ? AND created_at < ?", prev.from, prev.to);
  // Cumulative accounts at the end of each bucket.
  const before = count("SELECT count(*) AS n FROM users WHERE created_at < ?", cur.from);
  let running = before;
  const cumulative = signups.map((s) => (running += s));

  const dau = activeUsers(now - DAY, now);
  const wau = activeUsers(now - 7 * DAY, now);
  const mau = activeUsers(now - 30 * DAY, now);
  const activeRange = activeUsers(cur.from, cur.to);
  const activePrev = activeUsers(prev.from, prev.to);

  const methods = all<{ method: string; n: number }>(
    "SELECT CASE WHEN google_sub IS NOT NULL THEN 'Google' ELSE 'Password' END AS method, count(*) AS n FROM users WHERE created_at >= ? AND created_at < ? GROUP BY method",
    cur.from,
    cur.to,
  );
  const devices = all<{ device: string; n: number }>(
    "SELECT device, count(DISTINCT user_id) AS n FROM an_hits WHERE hour >= ? AND hour < ? GROUP BY device ORDER BY n DESC",
    Math.floor(cur.from / HOUR),
    Math.floor(cur.to / HOUR),
  );
  const installed = one<{ yes: number; no: number }>(
    `SELECT count(DISTINCT CASE WHEN json_extract(meta, '$.standalone') = 1 THEN user_id END) AS yes,
            count(DISTINCT CASE WHEN json_extract(meta, '$.standalone') = 0 THEN user_id END) AS no
     FROM an_events WHERE feature = 'app' AND action = 'open' AND at >= ? AND at < ?`,
    cur.from,
    cur.to,
  );

  const messages = sum(msgSeries);
  const prevMessages = count(
    `SELECT count(*) AS n FROM messages WHERE created_at >= ? AND created_at < ? AND text NOT LIKE '${CALL_PREFIX}%' AND text NOT LIKE '${NOTE_PREFIX}%'`,
    prev.from,
    prev.to,
  );
  const prevCalls = count("SELECT count(*) AS n FROM an_events WHERE feature = 'call' AND at >= ? AND at < ?", prev.from, prev.to);
  const callOutcomes = all<{ outcome: string; n: number }>(
    "SELECT json_extract(meta, '$.outcome') AS outcome, count(*) AS n FROM an_events WHERE feature = 'call' AND at >= ? AND at < ? GROUP BY outcome ORDER BY n DESC",
    cur.from,
    cur.to,
  );

  return {
    generatedAt: now,
    range,
    window: { from: cur.from, to: cur.to, step: cur.step, n: cur.n, buckets: Array.from({ length: cur.n }, (_, i) => cur.from + i * cur.step) },
    kpis: {
      users: { total: totalUsers, new: newUsers, prevNew },
      active: { dau, wau, mau, range: activeRange, prevRange: activePrev, online: online.size },
      messages: { value: messages, prev: prevMessages },
      calls: { value: sum(calls), prev: prevCalls, minutes: sum(callMinutes) },
      watch: { minutes: mv.totalMinutes, prevMinutes: mv.prevMinutes, viewers: mv.viewers },
      errors: { value: err.total, prev: err.prevTotal, affected: err.affected },
    },
    series: { signups, cumulative, active, messages: msgSeries, calls, callMinutes, watchMinutes: mv.watchMinutes },
    growth: { methods, devices, installed },
    calls: { outcomes: callOutcomes },
    heatmap: heatmap(cur.step === HOUR ? { ...cur, from: now - 7 * DAY, to: now } : cur),
    retention: retention(now),
    features: features(cur, prev),
    movies: mv,
    errors: err,
    vitals: vitals(cur),
    system: await system(),
    people: people(online),
  };
}

export type Report = Awaited<ReturnType<typeof report>>;
