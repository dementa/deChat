import "server-only";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { store } from "./blobs";
import { DATA_DIR, db } from "./db";
import { BUILTIN_STICKERS, builtinSticker, LIMITS, type Sticker } from "@/lib/types";

const DIR = path.join(/*turbopackIgnore: true*/ DATA_DIR, "stickers");
mkdirSync(DIR, { recursive: true });
export const stickerPath = (id: string) => path.join(DIR, id);

export class StickerError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

type Row = { id: string; kind: "sticker" | "gif"; type: string; width: number | null; height: number | null };
const toSticker = (r: Row): Sticker => ({ id: r.id, kind: r.kind, url: `/api/stickers/${r.id}`, width: r.width, height: r.height });

/** The image types a sticker/GIF may be, told apart by their first bytes (not the name). */
function sniff(b: Uint8Array): string | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

/** Save a new sticker or GIF and put it in my collection. */
export async function createSticker(ownerId: string, kind: "sticker" | "gif", bytes: Uint8Array, width?: number, height?: number) {
  const max = kind === "gif" ? LIMITS.gifMax : LIMITS.stickerMax;
  if (bytes.length > max) throw new StickerError(`That's too big (max ${max / 1024 / 1024} MB)`, 413);
  const type = sniff(bytes);
  if (!type) throw new StickerError("Use a PNG, WebP, JPEG or GIF image");
  const id = randomUUID();
  await writeFile(stickerPath(id), bytes);
  void store(`stickers/${id}`, type);
  const now = Date.now();
  const w = Number.isFinite(width) ? Math.round(width!) : null;
  const h = Number.isFinite(height) ? Math.round(height!) : null;
  db.prepare("INSERT INTO stickers (id, owner_id, kind, type, size, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, ownerId, kind, type, bytes.length, w, h, now,
  );
  db.prepare("INSERT INTO my_stickers (user_id, sticker_id, added_at) VALUES (?, ?, ?)").run(ownerId, id, now);
  return toSticker({ id, kind, type, width: w, height: h });
}

export function getSticker(id: unknown): (Sticker & { type: string }) | null {
  if (typeof id !== "string") return null;
  if (id.startsWith("b:")) {
    const name = id.slice(2);
    return (BUILTIN_STICKERS as readonly string[]).includes(name) ? { ...builtinSticker(name), type: "image/svg+xml" } : null;
  }
  const r = db.prepare("SELECT id, kind, type, width, height FROM stickers WHERE id = ?").get(id) as Row | undefined;
  return r ? { ...toSticker(r), type: r.type } : null;
}

/** My stickers and GIFs, newest first. */
export function myStickers(userId: string) {
  const rows = db
    .prepare(
      `SELECT s.id, s.kind, s.type, s.width, s.height FROM my_stickers m JOIN stickers s ON s.id = m.sticker_id
        WHERE m.user_id = ? ORDER BY m.added_at DESC LIMIT 300`,
    )
    .all(userId) as Row[];
  return {
    stickers: rows.filter((r) => r.kind === "sticker").map(toSticker),
    gifs: rows.filter((r) => r.kind === "gif").map(toSticker),
  };
}

/** Keep one someone sent me. */
export function saveSticker(userId: string, id: string) {
  if (!getSticker(id) || id.startsWith("b:")) throw new StickerError("Sticker not found", 404);
  db.prepare("INSERT INTO my_stickers (user_id, sticker_id, added_at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET added_at = excluded.added_at").run(
    userId, id, Date.now(),
  );
}

/** Take it out of my collection (messages that used it keep showing it). */
export function forgetSticker(userId: string, id: string) {
  db.prepare("DELETE FROM my_stickers WHERE user_id = ? AND sticker_id = ?").run(userId, id);
}
