import "server-only";
import { createReadStream, createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { backupDelete, backupList, backupPut, moveDiskToR2, r2Enabled } from "./blobs";
import { DATA_DIR, db } from "./db";

/**
 * Background jobs, started once when the server starts (see src/instrumentation.ts):
 *  - move any media still on disk into R2
 *  - a nightly backup of the database to the R2 backups bucket (30 kept)
 */

const KEEP_BACKUPS = 30;
const BACKUP_HOUR = 3; // server time

/** The type to store a disk file under, from what we know about it. */
function typeOf(key: string) {
  const [folder, name] = key.split("/");
  if (folder === "avatars" || folder === "posters" || folder === "wallpapers") return "image/jpeg";
  if (folder === "movies") {
    const v = db.prepare("SELECT type FROM movie_videos WHERE id = ?").get(name) as { type: string } | undefined;
    return v?.type ?? "video/mp4";
  }
  const table = folder === "stickers" ? "stickers" : folder === "stories" ? "stories" : "files";
  const row = db.prepare(`SELECT type FROM ${table} WHERE id = ?`).get(name) as { type: string } | undefined;
  return row?.type ?? "application/octet-stream";
}

const day = (d = new Date()) => d.toISOString().slice(0, 10);

/** Snapshot the database (consistent, while it's in use), gzip it, upload it, prune old ones. */
export async function backupNow() {
  const raw = path.join(/*turbopackIgnore: true*/ DATA_DIR, ".backup.db");
  const gz = `${raw}.gz`;
  await rm(raw, { force: true });
  try {
    db.exec(`VACUUM INTO '${raw.replace(/'/g, "''")}'`);
    await pipeline(createReadStream(raw), createGzip({ level: 9 }), createWriteStream(gz));
    const key = `db/dechat-${day()}.db.gz`;
    await backupPut(gz, key);
    const all = (await backupList("db/")).sort();
    for (const old of all.slice(0, Math.max(0, all.length - KEEP_BACKUPS))) await backupDelete(old);
    console.log(`[backup] saved ${key} (${all.length > KEEP_BACKUPS ? KEEP_BACKUPS : all.length} kept)`);
  } finally {
    await rm(raw, { force: true });
    await rm(gz, { force: true });
  }
}

let started = false;

export function startMaintenance() {
  if (started || !r2Enabled()) {
    if (!r2Enabled()) console.log("[storage] R2 not configured: media stays on disk, no off-server backups");
    return;
  }
  started = true;
  console.log("[storage] R2 on: moving disk media to R2, nightly backups at 03:00");
  setTimeout(() => void moveDiskToR2(typeOf).catch((e) => console.error("[blobs] move failed:", e)), 5_000).unref?.();

  let lastDay = "";
  const tick = async () => {
    const now = new Date();
    if (now.getHours() < BACKUP_HOUR || lastDay === day(now)) return;
    lastDay = day(now);
    // Already done today (e.g. we restarted after 03:00)?
    const today = await backupList(`db/dechat-${day(now)}`).catch(() => []);
    if (today.length) return;
    await backupNow().catch((e) => {
      lastDay = ""; // try again next hour
      console.error("[backup] failed:", e);
    });
  };
  // First run ever: back up straight away instead of waiting for 03:00.
  setTimeout(async () => {
    const any = await backupList("db/").catch(() => ["?"]);
    if (any.length === 0) {
      lastDay = day();
      await backupNow().catch((e) => {
        lastDay = "";
        console.error("[backup] first backup failed:", e);
      });
    } else void tick();
  }, 60_000).unref?.();
  setInterval(() => void tick(), 60 * 60_000).unref?.();
}
