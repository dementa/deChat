import "server-only";
import { randomUUID } from "node:crypto";
import { createWriteStream, mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { remove, store } from "./blobs";
import { DATA_DIR, db } from "./db";
import { makeStreamable } from "./media";
import { LIMITS, type FileMeta } from "@/lib/types";

const FILES_DIR = path.join(/*turbopackIgnore: true*/ DATA_DIR, "files");
mkdirSync(FILES_DIR, { recursive: true });

export const filePath = (id: string) => path.join(/*turbopackIgnore: true*/ FILES_DIR, id);

/** Types safe to show inline on our own origin. Everything else (html, svg, …) is download-only. */
const INLINE = /^(image\/(png|jpeg|gif|webp|avif|heic|heif)|video\/(mp4|webm|quicktime|ogg)|audio\/[\w.+-]+|application\/pdf)$/;
export const isInline = (type: string) => INLINE.test(type);

export class TooLarge extends Error {}

type FileRow = Omit<FileMeta, "waveform"> & { conversation_id: string; uploader_id: string; waveform: string | null };

export const parseWaveform = (w: string | null | undefined) =>
  w ? w.split(",").map((n) => Math.max(0, Math.min(100, Number(n) || 0))) : null;

/** Streams an upload to disk (never buffered in memory), capped at `max` bytes (default LIMITS.fileMax). */
export async function saveUpload(
  body: ReadableStream<Uint8Array>,
  meta: {
    conversationId: string;
    uploaderId: string;
    name: string;
    type: string;
    width?: number;
    height?: number;
    duration?: number;
    waveform?: number[];
  },
  max: number = LIMITS.fileMax,
): Promise<FileMeta> {
  const id = randomUUID();
  let size = 0;
  const cap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      cb(size > max ? new TooLarge() : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(body as never), cap, createWriteStream(filePath(id), { flags: "wx" }));
  } catch (err) {
    await rm(filePath(id), { force: true });
    throw err;
  }
  if (size === 0) {
    await rm(filePath(id), { force: true });
    throw new Error("Empty file");
  }
  const file: FileMeta = {
    id,
    name: meta.name,
    type: meta.type,
    size,
    width: meta.width ?? null,
    height: meta.height ?? null,
    duration: meta.duration ?? null,
    waveform: meta.waveform ?? null,
  };
  db.prepare(
    `INSERT INTO files (id, conversation_id, uploader_id, name, type, size, width, height, duration, waveform, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    meta.conversationId,
    meta.uploaderId,
    file.name,
    file.type,
    size,
    file.width ?? null,
    file.height ?? null,
    file.duration ?? null,
    meta.waveform?.join(",") ?? null,
    Date.now(),
  );
  // In the background: make fragmented MP4s streamable, then off to R2 (served from disk until it's there).
  void (async () => {
    const fixed = await makeStreamable(filePath(id), file.type).catch(() => null);
    if (fixed) db.prepare("UPDATE files SET size = ? WHERE id = ?").run(fixed, id);
    await store(`files/${id}`, file.type);
  })();
  return file;
}

export function getFile(id: string) {
  const row = db
    .prepare("SELECT id, conversation_id, uploader_id, name, type, size, width, height, duration, waveform FROM files WHERE id = ?")
    .get(id) as FileRow | undefined;
  return row ? { ...row } : null;
}

/**
 * Can this user see (and so reuse) this file? Yes if they uploaded it, or it lives in,
 * was sent in, or was played in a Duet of a chat they're in. Reusing a file in another
 * chat references the same bytes, which lets that chat's members see it too.
 */
export function canAccessFile(userId: string, fileId: string) {
  return !!db
    .prepare(
      `SELECT 1 FROM files f WHERE f.id = ? AND (
         f.uploader_id = ?
         OR EXISTS (SELECT 1 FROM members m WHERE m.conversation_id = f.conversation_id AND m.user_id = ?)
         OR EXISTS (SELECT 1 FROM messages x JOIN members m ON m.conversation_id = x.conversation_id
                     WHERE x.file_id = f.id AND m.user_id = ?)
         OR EXISTS (SELECT 1 FROM duet_media d JOIN members m ON m.conversation_id = d.conversation_id
                     WHERE d.file_id = f.id AND m.user_id = ?))`,
    )
    .get(fileId, userId, userId, userId, userId);
}

export const toMeta = (f: NonNullable<ReturnType<typeof getFile>>): FileMeta => ({
  id: f.id,
  name: f.name,
  type: f.type,
  size: f.size,
  width: f.width,
  height: f.height,
  duration: f.duration,
  waveform: parseWaveform(f.waveform),
});

/** Files I can reuse anywhere: my uploads and everything shared in my chats and Duets, newest first. */
export function myFiles(userId: string, limit = 200): (FileMeta & { createdAt: number; uploadedByMe: boolean })[] {
  const rows = db
    .prepare(
      `SELECT f.id, f.conversation_id, f.uploader_id, f.name, f.type, f.size, f.width, f.height, f.duration, f.waveform,
              f.created_at AS createdAt
         FROM files f
        WHERE f.id IN (
                SELECT x.file_id FROM messages x JOIN members m ON m.conversation_id = x.conversation_id
                 WHERE m.user_id = ? AND x.file_id IS NOT NULL
                UNION SELECT d.file_id FROM duet_media d JOIN members m ON m.conversation_id = d.conversation_id
                 WHERE m.user_id = ?)
           OR (f.uploader_id = ? AND (EXISTS (SELECT 1 FROM messages x WHERE x.file_id = f.id)
                                      OR EXISTS (SELECT 1 FROM duet_media d WHERE d.file_id = f.id)))
        ORDER BY f.created_at DESC LIMIT ?`,
    )
    .all(userId, userId, userId, limit) as (NonNullable<ReturnType<typeof getFile>> & { createdAt: number })[];
  return rows.map((r) => ({ ...toMeta(r), createdAt: r.createdAt, uploadedByMe: r.uploader_id === userId }));
}

/**
 * A file this user may attach to a message in this chat: their fresh upload here
 * (not attached yet), or any file they can already see elsewhere (reuse).
 */
export function claimableFile(fileId: unknown, uploaderId: string, conversationId: string): FileMeta | null {
  if (typeof fileId !== "string") return null;
  const f = getFile(fileId);
  if (!f) return null;
  const fresh =
    f.uploader_id === uploaderId &&
    f.conversation_id === conversationId &&
    !db.prepare("SELECT 1 FROM messages WHERE file_id = ?").get(fileId);
  if (!fresh && !canAccessFile(uploaderId, fileId)) return null;
  return {
    id: f.id,
    name: f.name,
    type: f.type,
    size: f.size,
    width: f.width,
    height: f.height,
    duration: f.duration,
    waveform: parseWaveform(f.waveform),
  };
}

/** Delete uploads never attached to a message or a Duet (abandoned sends) after a day. */
export async function deleteFile(id: string) {
  await remove(`files/${id}`);
  db.prepare("DELETE FROM files WHERE id = ?").run(id);
}

export async function sweepOrphans() {
  const old = db
    .prepare(
      `SELECT id FROM files WHERE created_at < ?
         AND id NOT IN (SELECT file_id FROM messages WHERE file_id IS NOT NULL)
         AND id NOT IN (SELECT file_id FROM duet_media)`,
    )
    .all(Date.now() - 86_400_000) as { id: string }[];
  for (const { id } of old) {
    await remove(`files/${id}`);
    db.prepare("DELETE FROM files WHERE id = ?").run(id);
  }
}
