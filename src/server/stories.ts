import "server-only";
import { randomUUID } from "node:crypto";
import { createWriteStream, mkdirSync } from "node:fs";
import { rm, stat } from "node:fs/promises";
import path from "node:path";
import { track } from "./analytics";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { remove, store } from "./blobs";
import { blockedEither, blockedIds, circleIds, inCircle } from "./circle";
import { DATA_DIR, db, transaction } from "./db";
import { makeStreamable } from "./media";
import { isMovieAdmin } from "./movies";
import { isSuperAdmin } from "./chat";
import { pushTo } from "./push";
import { hub } from "./realtime";
import { DECHAT_USER, LIMITS, STORY_BACKGROUNDS, type Story, type StoryAudience, type StoryGroup, type User } from "@/lib/types";

/**
 * Stories (status updates): a line of text on a color, or a photo/video with a caption.
 * Each lasts 24 hours. Who sees it: everyone ("global"), my circle, only some of my
 * circle, or my circle except some.
 *
 * deChat itself posts too: admins (DECHAT_ADMINS, else DECHAT_MOVIE_ADMINS — usernames or
 * emails) can post an "official" story. It goes to everyone, shows as from deChat, and
 * every admin can see its views and take it down.
 */

export function isDechatAdmin(user: User | null) {
  if (!user) return false;
  if (isSuperAdmin(user.id)) return true;
  const list = (process.env.DECHAT_ADMINS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return isMovieAdmin(user);
  if (list.includes(user.username.toLowerCase())) return true;
  const row = db.prepare("SELECT email FROM users WHERE id = ?").get(user.id) as { email: string | null } | undefined;
  return !!row?.email && list.includes(row.email.toLowerCase());
}

const DIR = path.join(/*turbopackIgnore: true*/ DATA_DIR, "stories");
mkdirSync(/*turbopackIgnore: true*/ DIR, { recursive: true });
export const storyPath = (id: string) => path.join(/*turbopackIgnore: true*/ DIR, id);

export class StoryError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

class TooLarge extends Error {}

type Row = {
  id: string;
  user_id: string;
  kind: Story["kind"];
  text: string;
  bg: number;
  type: string | null;
  size: number | null;
  width: number | null;
  height: number | null;
  duration: number | null;
  audience: StoryAudience;
  official: number;
  created_at: number;
  expires_at: number;
};

const AUDIENCES: StoryAudience[] = ["global", "circle", "only", "except"];
const MEDIA_TYPE = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|webm|quicktime))$/;

const peopleOf = (storyId: string) =>
  (db.prepare("SELECT user_id FROM story_people WHERE story_id = ?").all(storyId) as { user_id: string }[]).map((r) => r.user_id);

/** May this person see this story? */
function canSee(viewerId: string, s: Pick<Row, "id" | "user_id" | "audience"> & { official?: number }, people?: Set<string>) {
  if (s.user_id === viewerId) return true;
  // Blocks hide everything either way, even "everyone" posts (but not deChat's own announcements).
  if (s.audience === "global") return !!s.official || !blockedEither(viewerId, s.user_id);
  if (!inCircle(viewerId, s.user_id)) return false;
  if (s.audience === "circle") return true;
  const listed = people ? people.has(viewerId) : peopleOf(s.id).includes(viewerId);
  return s.audience === "only" ? listed : !listed;
}

const getRow = (id: unknown) =>
  typeof id === "string" ? (db.prepare("SELECT * FROM stories WHERE id = ? AND expires_at > ?").get(id, Date.now()) as Row | undefined) : undefined;

/** A story this person may see (for serving its photo/video). */
export function visibleStory(viewerId: string, id: string) {
  const s = getRow(id);
  return s && canSee(viewerId, s) ? s : null;
}

/** Everyone who may see a story right now (for live updates). */
function audienceOf(s: Pick<Row, "id" | "user_id" | "audience">): string[] {
  if (s.audience === "global") return hub.onlineIds();
  const circle = circleIds(s.user_id);
  if (s.audience === "circle") return [s.user_id, ...circle];
  const people = new Set(peopleOf(s.id));
  return [s.user_id, ...circle.filter((id) => (s.audience === "only" ? people.has(id) : !people.has(id)))];
}

function cleanAudience(ownerId: string, audience: unknown, people: unknown): { audience: StoryAudience; people: string[] } {
  const a = AUDIENCES.includes(audience as StoryAudience) ? (audience as StoryAudience) : "circle";
  if (a === "global" || a === "circle") return { audience: a, people: [] };
  const mine = new Set(circleIds(ownerId));
  const list = Array.isArray(people) ? [...new Set(people.filter((p): p is string => typeof p === "string" && mine.has(p)))] : [];
  if (a === "only" && list.length === 0) throw new StoryError("Pick at least one person to share with");
  return { audience: a, people: list.slice(0, 500) };
}

function insert(row: Row, people: string[]) {
  track(row.user_id, "story", "post", null, { kind: row.kind });
  transaction(() => {
    db.prepare(
      `INSERT INTO stories (id, user_id, kind, text, bg, type, size, width, height, duration, audience, official, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      row.id, row.user_id, row.kind, row.text, row.bg, row.type, row.size, row.width, row.height, row.duration,
      row.audience, row.official, row.created_at, row.expires_at,
    );
    const add = db.prepare("INSERT INTO story_people (story_id, user_id) VALUES (?, ?)");
    for (const p of people) add.run(row.id, p);
  });
  hub.publish(audienceOf(row), { type: "stories" });
  if (row.official) {
    // An announcement: a notification to everyone (but whoever posted it).
    const everyone = (db.prepare("SELECT DISTINCT user_id FROM push_subscriptions WHERE user_id != ?").all(row.user_id) as { user_id: string }[]).map(
      (r) => r.user_id,
    );
    const body = row.text || (row.kind === "video" ? "New video" : "New photo");
    pushTo(everyone, () => ({ title: "deChat", body: body.length > 140 ? `${body.slice(0, 139)}…` : body, url: "/?story=dechat", tag: "dechat-story" }));
  }
}

/** Official: posted as deChat to everyone. Only admins. */
function official(owner: User, wanted: unknown) {
  if (wanted !== true && wanted !== "1") return false;
  if (!isDechatAdmin(owner)) throw new StoryError("Only deChat admins can post as deChat", 403);
  return true;
}

const cleanText = (t: unknown) =>
  (typeof t === "string" ? t : "").replace(/\r\n/g, "\n").replace(/\n{4,}/g, "\n\n\n").trim().slice(0, LIMITS.storyTextMax);

/** Post a text status. */
export function createTextStory(owner: User, body: Record<string, unknown>) {
  const text = cleanText(body.text);
  if (!text) throw new StoryError("Write something first");
  const isOfficial = official(owner, body.official);
  const { audience, people } = isOfficial ? { audience: "global" as const, people: [] } : cleanAudience(owner.id, body.audience, body.people);
  const bg = Number.isInteger(body.bg) && (body.bg as number) >= 0 && (body.bg as number) < STORY_BACKGROUNDS.length ? (body.bg as number) : 0;
  const now = Date.now();
  const row: Row = {
    id: randomUUID(), user_id: owner.id, kind: "text", text, bg, type: null, size: null, width: null, height: null, duration: null,
    audience, official: Number(isOfficial), created_at: now, expires_at: now + LIMITS.storyTtlMs,
  };
  insert(row, people);
  return row.id;
}

/**
 * Post a photo or video, sent as the raw request body.
 * Query: audience, people (comma-separated ids), caption, w, h, d (video seconds).
 */
export async function createMediaStory(owner: User, req: Request) {
  const q = new URL(req.url).searchParams;
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!MEDIA_TYPE.test(type)) throw new StoryError("Use a photo (JPEG, PNG, WebP, GIF) or a video (MP4, WebM, MOV)", 415);
  const kind = type.startsWith("video/") ? "video" : "image";
  const max = kind === "video" ? LIMITS.storyVideoMax : LIMITS.storyImageMax;
  const limit = `${Math.round(max / 1024 / 1024)} MB`;
  if (Number(req.headers.get("content-length") ?? 0) > max) throw new StoryError(`Status ${kind}s are limited to ${limit}`, 413);
  if (!req.body) throw new StoryError("Nothing uploaded");
  const isOfficial = official(owner, q.get("official"));
  const { audience, people } = isOfficial
    ? { audience: "global" as const, people: [] }
    : cleanAudience(owner.id, q.get("audience"), (q.get("people") ?? "").split(",").filter(Boolean));
  const num = (k: string, hi: number) => {
    const n = Number(q.get(k));
    return Number.isFinite(n) && n > 0 && n < hi ? n : null;
  };
  const seconds = num("d", 24 * 3600);
  if (kind === "video" && seconds && seconds > LIMITS.storyVideoSeconds + 1) {
    throw new StoryError(`Status videos can be up to ${LIMITS.storyVideoSeconds} seconds`);
  }

  const id = randomUUID();
  let size = 0;
  const cap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      cb(size > max ? new TooLarge() : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(req.body as never), cap, createWriteStream(/*turbopackIgnore: true*/ storyPath(id), { flags: "wx" }));
    if (!size) throw new StoryError("Nothing uploaded");
  } catch (err) {
    await rm(/*turbopackIgnore: true*/ storyPath(id), { force: true });
    if (err instanceof TooLarge) throw new StoryError(`Status ${kind}s are limited to ${limit}`, 413);
    if (err instanceof StoryError) throw err;
    throw new StoryError("Upload failed");
  }
  if (kind === "video") {
    const fixed = await makeStreamable(storyPath(id), type);
    if (fixed) size = (await stat(/*turbopackIgnore: true*/ storyPath(id))).size;
  }
  const now = Date.now();
  const w = num("w", 100_000);
  const h = num("h", 100_000);
  const row: Row = {
    id, user_id: owner.id, kind, text: cleanText(q.get("caption")).slice(0, 300), bg: 0, type, size,
    width: w && Math.round(w), height: h && Math.round(h), duration: seconds && Math.round(seconds * 10) / 10,
    audience, official: Number(isOfficial), created_at: now, expires_at: now + LIMITS.storyTtlMs,
  };
  insert(row, people);
  void store(`stories/${id}`, type);
  return id;
}

/** Every story I can see, grouped by person: me first, then unseen, then seen. */
export function storyFeed(meUser: User): StoryGroup[] {
  sweepSoon();
  const me = meUser.id;
  const admin = isDechatAdmin(meUser);
  const now = Date.now();
  const circle = new Set(circleIds(me));
  const blocked = blockedIds(me);
  const ids = [me, ...circle];
  const rows = db
    .prepare(
      `SELECT * FROM stories WHERE expires_at > ?
         AND (audience = 'global' OR user_id IN (SELECT value FROM json_each(?)))
       ORDER BY created_at`,
    )
    .all(now, JSON.stringify(ids)) as Row[];
  if (!rows.length) return [];

  const listed = new Map<string, Set<string>>();
  for (const r of db
    .prepare(
      `SELECT p.story_id, p.user_id FROM story_people p JOIN stories s ON s.id = p.story_id WHERE s.expires_at > ?
         AND s.user_id IN (SELECT value FROM json_each(?))`,
    )
    .all(now, JSON.stringify(ids)) as { story_id: string; user_id: string }[]) {
    let set = listed.get(r.story_id);
    if (!set) listed.set(r.story_id, (set = new Set()));
    set.add(r.user_id);
  }
  const seen = new Set(
    (
      db
        .prepare("SELECT v.story_id FROM story_views v JOIN stories s ON s.id = v.story_id WHERE v.viewer_id = ? AND s.expires_at > ?")
        .all(me, now) as { story_id: string }[]
    ).map((r) => r.story_id),
  );
  const views = new Map(
    (
      db
        .prepare(
          `SELECT v.story_id, count(*) AS n FROM story_views v JOIN stories s ON s.id = v.story_id
            WHERE (s.user_id = ? OR (s.official = 1 AND ?)) AND s.expires_at > ? GROUP BY v.story_id`,
        )
        .all(me, Number(admin), now) as { story_id: string; n: number }[]
    ).map((r) => [r.story_id, r.n]),
  );

  const byUser = new Map<string, Story[]>();
  for (const r of rows) {
    const people = listed.get(r.id) ?? new Set<string>();
    // Circle-only kinds already need the circle (the query only fetched my circle's); check the lists.
    if (r.user_id !== me && r.audience !== "global" && !canSee(me, r, people)) continue;
    if (r.user_id !== me && !r.official && blocked.has(r.user_id)) continue;
    // Official ones are deChat's: every admin manages them, and they're grouped under deChat.
    const mine = r.official ? admin : r.user_id === me;
    const owner = r.official ? DECHAT_USER.id : r.user_id;
    const story: Story = {
      id: r.id,
      userId: r.user_id,
      kind: r.kind,
      text: r.text,
      bg: r.bg,
      width: r.width,
      height: r.height,
      duration: r.duration,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      seen: r.user_id === me || seen.has(r.id),
      ...(mine ? { audience: r.audience, people: [...people], views: views.get(r.id) ?? 0 } : {}),
    };
    const list = byUser.get(owner);
    if (list) list.push(story);
    else byUser.set(owner, [story]);
  }
  if (!byUser.size) return [];
  const users = new Map(
    (
      db
        .prepare("SELECT id, username, name, avatar FROM users WHERE id IN (SELECT value FROM json_each(?))")
        .all(JSON.stringify([...byUser.keys()])) as User[]
    ).map((u) => [u.id, { ...u }]),
  );
  const groups: StoryGroup[] = [];
  for (const [userId, stories] of byUser) {
    if (userId === DECHAT_USER.id) groups.push({ user: DECHAT_USER, stories, inCircle: false, official: true });
    const user = users.get(userId);
    if (user) groups.push({ user, stories, inCircle: circle.has(userId) });
  }
  const latest = (g: StoryGroup) => g.stories[g.stories.length - 1].createdAt;
  const unseen = (g: StoryGroup) => g.stories.some((s) => !s.seen);
  return groups.sort(
    (a, b) =>
      Number(b.user.id === me) - Number(a.user.id === me) ||
      Number(!!b.official && unseen(b)) - Number(!!a.official && unseen(a)) ||
      Number(unseen(b)) - Number(unseen(a)) ||
      Number(b.inCircle) - Number(a.inCircle) ||
      latest(b) - latest(a),
  );
}

/** I saw it. Tells the owner so their view count goes up. */
export function markViewed(viewerId: string, id: string) {
  const s = visibleStory(viewerId, id);
  if (!s || s.user_id === viewerId) return;
  const r = db.prepare("INSERT INTO story_views (story_id, viewer_id, viewed_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").run(id, viewerId, Date.now());
  if (r.changes) {
    hub.publish([s.user_id], { type: "stories" });
    track(viewerId, "story", "view");
  }
  // (Official ones: the poster hears about it; other admins see it on their next refresh.)
}

/** Who saw my story, most recent first. */
const manages = (user: User, s: Row) => (s.official ? isDechatAdmin(user) : s.user_id === user.id);

export function storyViewers(owner: User, id: string) {
  const s = getRow(id);
  if (!s || !manages(owner, s)) throw new StoryError("Status not found", 404);
  return db
    .prepare(
      `SELECT u.id, u.username, u.name, u.avatar, v.viewed_at AS viewedAt FROM story_views v JOIN users u ON u.id = v.viewer_id
        WHERE v.story_id = ? ORDER BY v.viewed_at DESC`,
    )
    .all(id) as (User & { viewedAt: number })[];
}

/** Take my story down before its 24 hours are up. */
export async function deleteStory(owner: User, id: string) {
  const s = getRow(id);
  if (!s || !manages(owner, s)) throw new StoryError("Status not found", 404);
  const audience = audienceOf(s);
  db.prepare("DELETE FROM stories WHERE id = ?").run(id);
  hub.publish(audience, { type: "stories" });
  if (s.kind !== "text") await remove(`stories/${id}`);
}

/* Expired stories: rows and photos/videos are deleted for good. */

let lastSweep = 0;
function sweepSoon() {
  if (Date.now() - lastSweep < 10 * 60_000) return;
  lastSweep = Date.now();
  void sweepStories().catch((e) => console.error("[stories] sweep failed:", e));
}

export async function sweepStories() {
  const old = db.prepare("SELECT id, kind FROM stories WHERE expires_at <= ?").all(Date.now()) as { id: string; kind: string }[];
  if (!old.length) return;
  db.prepare("DELETE FROM stories WHERE expires_at <= ?").run(Date.now());
  for (const s of old) if (s.kind !== "text") await remove(`stories/${s.id}`).catch(() => {});
}
