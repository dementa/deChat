import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { localPath, remove, store } from "./blobs";
import { db, DATA_DIR } from "./db";
import { hub } from "./realtime";
import type { Wallpaper } from "@/lib/types";

export class WallpaperError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/** Photos are resized on the phone first (≤ 2000px JPEG), so they're small. */
export const PHOTO_MAX = 950 * 1024;

const isMember = (userId: string, chatId: string) =>
  !!db.prepare("SELECT 1 FROM members WHERE conversation_id = ? AND user_id = ?").get(chatId, userId);

const ownsPhoto = (userId: string, id: string) =>
  !!db.prepare("SELECT 1 FROM wallpaper_photos WHERE id = ? AND owner_id = ?").get(id, userId);

/** Every wallpaper I set: "" is my default, the rest are per chat. */
export function myWallpapers(userId: string): Record<string, Wallpaper> {
  const out: Record<string, Wallpaper> = {};
  for (const r of db.prepare("SELECT chat_id, spec FROM wallpapers WHERE owner_id = ?").all(userId) as { chat_id: string; spec: string }[]) {
    try {
      out[r.chat_id] = JSON.parse(r.spec);
    } catch {}
  }
  return out;
}

function clean(userId: string, raw: unknown): Wallpaper {
  const w = (raw ?? {}) as Record<string, unknown>;
  const dim = Math.max(0, Math.min(70, Math.round(Number(w.dim) || 0)));
  // My bubbles' color (a chat theme), optional.
  const bubble = typeof w.bubble === "string" && /^#[0-9a-f]{6}$/i.test(w.bubble) ? { bubble: w.bubble.toLowerCase() } : {};
  switch (w.kind) {
    case "theme":
      return { kind: "theme", dim, ...bubble };
    case "preset":
      if (typeof w.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(w.id)) break;
      return { kind: "preset", id: w.id, dim, ...bubble };
    case "color":
      if (typeof w.value !== "string" || !/^#[0-9a-f]{6}$/i.test(w.value)) break;
      return { kind: "color", value: w.value.toLowerCase(), dim, ...bubble };
    case "photo":
      if (typeof w.id !== "string" || !ownsPhoto(userId, w.id)) break;
      return { kind: "photo", id: w.id, dim, ...bubble };
  }
  throw new WallpaperError("That wallpaper doesn't look right");
}

/** Set (or with null, clear) my wallpaper for one chat, or my default when chatId is "". */
export async function setWallpaper(userId: string, chatId: unknown, spec: unknown) {
  const chat = typeof chatId === "string" ? chatId : "";
  if (chat && !isMember(userId, chat)) throw new WallpaperError("Chat not found", 404);
  if (spec === null) {
    db.prepare("DELETE FROM wallpapers WHERE owner_id = ? AND chat_id = ?").run(userId, chat);
  } else {
    const w = clean(userId, spec);
    db.prepare(
      `INSERT INTO wallpapers (owner_id, chat_id, spec, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (owner_id, chat_id) DO UPDATE SET spec = excluded.spec, updated_at = excluded.updated_at`,
    ).run(userId, chat, JSON.stringify(w), Date.now());
  }
  await dropUnusedPhotos(userId);
  hub.publish([userId], { type: "wallpapers" });
  return myWallpapers(userId);
}

/** Save an uploaded photo (already a small JPEG). It's mine only. */
export async function savePhoto(userId: string, req: Request) {
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "image/jpeg") throw new WallpaperError("Wallpaper photos must be JPEG", 415);
  if (Number(req.headers.get("content-length") ?? 0) > PHOTO_MAX) throw new WallpaperError("That photo is too big", 413);
  const bytes = Buffer.from(await req.arrayBuffer());
  if (!bytes.length) throw new WallpaperError("Nothing uploaded");
  if (bytes.length > PHOTO_MAX) throw new WallpaperError("That photo is too big", 413);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new WallpaperError("Wallpaper photos must be JPEG", 415);
  const id = randomUUID();
  const key = `wallpapers/${id}`;
  await mkdir(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ DATA_DIR, "wallpapers"), { recursive: true });
  await writeFile(/*turbopackIgnore: true*/ localPath(key), bytes);
  db.prepare("INSERT INTO wallpaper_photos (id, owner_id, created_at) VALUES (?, ?, ?)").run(id, userId, Date.now());
  await store(key, "image/jpeg");
  return id;
}

export const photoOwner = (id: string) =>
  (db.prepare("SELECT owner_id FROM wallpaper_photos WHERE id = ?").get(id) as { owner_id: string } | undefined)?.owner_id;

/** Delete my photos no wallpaper uses any more (older than 10 min, so a fresh upload isn't lost before it's set). */
async function dropUnusedPhotos(userId: string) {
  const used = new Set(
    Object.values(myWallpapers(userId))
      .filter((w): w is Extract<Wallpaper, { kind: "photo" }> => w.kind === "photo")
      .map((w) => w.id),
  );
  const rows = db
    .prepare("SELECT id FROM wallpaper_photos WHERE owner_id = ? AND created_at < ?")
    .all(userId, Date.now() - 10 * 60_000) as { id: string }[];
  for (const { id } of rows) {
    if (used.has(id)) continue;
    db.prepare("DELETE FROM wallpaper_photos WHERE id = ?").run(id);
    await remove(`wallpapers/${id}`).catch(() => {});
  }
}
