import "server-only";
import { isMember, isRoom, otherMember } from "./chat";
import { blockReason, inCircle } from "./circle";
import { saveUpload, sweepOrphans, TooLarge } from "./files";
import { error, json } from "./http";
import type { FileMeta, User } from "@/lib/types";

let lastSweep = 0;

/**
 * Save one upload sent as the raw request body.
 * Headers: Content-Type, X-File-Name (URI-encoded), optional X-Width / X-Height / X-Duration / X-Waveform.
 * `accept` can refuse a type before any bytes are stored.
 */
export async function handleUpload(
  req: Request,
  conversationId: string,
  user: User,
  max: number,
  accept?: (type: string) => string | null,
  after?: (file: FileMeta) => void,
) {
  if (!isMember(user.id, conversationId)) return error("Chat not found", 404);
  // Rooms: any member may add songs/videos. 1:1 chats: only with people in my circle.
  if (!isRoom(conversationId)) {
    const other = otherMember(user.id, conversationId);
    if (!other || !inCircle(user.id, other)) return error((other && blockReason(user.id, other)) || "You can only message people in your circle", 403);
  }
  const limit = max >= 1024 ** 3 ? `${Math.round(max / 1024 ** 3)} GB` : `${Math.round(max / 1024 ** 2)} MB`;
  if (Number(req.headers.get("content-length") ?? 0) > max) return error(`Files are limited to ${limit}`, 413);
  if (!req.body) return error("No file", 400);

  let name = "file";
  try {
    name = decodeURIComponent(req.headers.get("x-file-name") ?? "file");
  } catch {}
  name = name.replace(/[\u0000-\u001f\u007f/\\]/g, "_").trim().slice(0, 200) || "file";
  const rawType = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(rawType) ? rawType : "application/octet-stream";
  const refused = accept?.(type);
  if (refused) return error(refused, 415);
  const dim = (h: string) => {
    const n = Number(req.headers.get(h));
    return Number.isInteger(n) && n > 0 && n < 100_000 ? n : undefined;
  };
  const seconds = Number(req.headers.get("x-duration"));
  const duration = Number.isFinite(seconds) && seconds > 0 && seconds < 24 * 3600 ? Math.round(seconds * 10) / 10 : undefined;
  const peaks = (req.headers.get("x-waveform") ?? "")
    .split(",")
    .filter(Boolean)
    .slice(0, 128)
    .map((n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0))));

  try {
    const file = await saveUpload(
      req.body,
      {
        conversationId,
        uploaderId: user.id,
        name,
        type,
        width: dim("x-width"),
        height: dim("x-height"),
        duration,
        waveform: peaks.length >= 8 ? peaks : undefined,
        encrypted: req.headers.get("x-encrypted") === "1",
      },
      max,
    );
    after?.(file);
    if (Date.now() - lastSweep > 3_600_000) {
      lastSweep = Date.now();
      sweepOrphans().catch(() => {});
    }
    return json({ file }, 201);
  } catch (err) {
    if (err instanceof TooLarge) return error(`Files are limited to ${limit}`, 413);
    return error("Upload failed", 400);
  }
}
