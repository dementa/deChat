import "server-only";
import { randomUUID } from "node:crypto";
import { createWriteStream, mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DATA_DIR, db } from "./db";
import { LIMITS, type FileMeta } from "@/lib/types";

const FILES_DIR = path.join(DATA_DIR, "files");
mkdirSync(FILES_DIR, { recursive: true });

export const filePath = (id: string) => path.join(FILES_DIR, id);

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
  return file;
}

export function getFile(id: string) {
  const row = db
    .prepare("SELECT id, conversation_id, uploader_id, name, type, size, width, height, duration, waveform FROM files WHERE id = ?")
    .get(id) as FileRow | undefined;
  return row ? { ...row } : null;
}

/** An upload this user made in this chat that isn't attached to a message yet. */
export function claimableFile(fileId: unknown, uploaderId: string, conversationId: string): FileMeta | null {
  if (typeof fileId !== "string") return null;
  const f = getFile(fileId);
  if (!f || f.uploader_id !== uploaderId || f.conversation_id !== conversationId) return null;
  if (db.prepare("SELECT 1 FROM messages WHERE file_id = ?").get(fileId)) return null;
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
  await rm(filePath(id), { force: true });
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
    await rm(filePath(id), { force: true });
    db.prepare("DELETE FROM files WHERE id = ?").run(id);
  }
}
