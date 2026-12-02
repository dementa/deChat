import "server-only";
import { AwsClient } from "aws4fetch";
import { createReadStream, existsSync } from "node:fs";
import { open, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { DATA_DIR } from "./db";

/**
 * Where media lives. With Cloudflare R2 set up (R2_* in /srv/dechat/env), files are
 * kept in the R2 bucket and browsers fetch them straight from R2 via short-lived
 * signed links. Without it — or for anything not moved yet — they stay on disk
 * under DATA_DIR/<folder>/<name>, exactly as before.
 *
 * Keys mirror the disk layout: "files/<id>", "avatars/<userId>.jpg", "stickers/<id>".
 */

const env = (k: string) => process.env[k]?.trim() || "";
// The account id, given directly or read from the S3 endpoint Cloudflare shows (https://<id>.r2.cloudflarestorage.com).
const ACCOUNT = env("R2_ACCOUNT_ID") || /^(?:https:\/\/)?([0-9a-f]{32})\.r2\.cloudflarestorage\.com/i.exec(env("R2_ENDPOINT"))?.[1] || "";
export const MEDIA_BUCKET = env("R2_BUCKET") || "dechat-media";
export const BACKUP_BUCKET = env("R2_BACKUP_BUCKET") || "dechat-backups";

const client =
  ACCOUNT && env("R2_ACCESS_KEY_ID") && env("R2_SECRET_ACCESS_KEY")
    ? new AwsClient({
        accessKeyId: env("R2_ACCESS_KEY_ID"),
        secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
        service: "s3",
        region: "auto",
      })
    : null;

export const r2Enabled = () => client !== null;
const endpoint = (bucket: string, key = "") => `https://${ACCOUNT}.r2.cloudflarestorage.com/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

// turbopackIgnore: runtime data folder, not part of the build (else the whole project gets traced in).
export const localPath = (key: string) => path.join(/*turbopackIgnore: true*/ DATA_DIR, ...key.split("/"));

/** Pieces of a big upload. R2 wants every part but the last to be at least 5 MB. */
const PART = 16 * 1024 * 1024;

/**
 * Signed request to R2. aws4fetch's own fetch() re-wraps the body in a Request, which can
 * turn it into a stream with no length, and R2 then refuses it (411 MissingContentLength).
 * So sign with it, but send the original bytes ourselves: fetch sets Content-Length from them.
 */
async function r2(url: string, init: { method: string; body?: Uint8Array<ArrayBuffer> | string; headers?: Record<string, string> } = { method: "GET" }) {
  const body = init.body ?? (init.method === "GET" || init.method === "DELETE" ? undefined : "");
  const signed = await client!.sign(url, { method: init.method, headers: init.headers, body });
  return fetch(signed.url, { method: init.method, headers: signed.headers, body });
}

async function ok(res: Response, what: string) {
  if (!res.ok) throw new Error(`R2 ${what} failed: ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return res;
}

/** Upload a file from disk to a bucket (in parts when it's big, so memory stays small). */
export async function putFromDisk(file: string, key: string, type: string, bucket = MEDIA_BUCKET) {
  if (!client) throw new Error("R2 is not configured");
  const { size } = await stat(file);
  if (size <= PART) {
    const fh = await open(file);
    try {
      const body = new Uint8Array(size);
      await fh.read(body, 0, size, 0);
      await ok(await r2(endpoint(bucket, key), { method: "PUT", body, headers: { "Content-Type": type } }), "upload");
    } finally {
      await fh.close();
    }
    return;
  }
  const base = endpoint(bucket, key);
  const init = await ok(await r2(`${base}?uploads`, { method: "POST", headers: { "Content-Type": type } }), "start upload");
  const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(await init.text())?.[1];
  if (!uploadId) throw new Error("R2 didn't start the upload");
  const parts: string[] = [];
  const fh = await open(file);
  try {
    for (let n = 1, at = 0; at < size; n++, at += PART) {
      const len = Math.min(PART, size - at);
      const chunk = new Uint8Array(len);
      await fh.read(chunk, 0, len, at);
      const res = await ok(
        await r2(`${base}?partNumber=${n}&uploadId=${encodeURIComponent(uploadId)}`, { method: "PUT", body: chunk }),
        "upload part",
      );
      parts.push(`<Part><PartNumber>${n}</PartNumber><ETag>${res.headers.get("etag")}</ETag></Part>`);
    }
    await ok(
      await r2(`${base}?uploadId=${encodeURIComponent(uploadId)}`, {
        method: "POST",
        body: `<CompleteMultipartUpload>${parts.join("")}</CompleteMultipartUpload>`,
      }),
      "finish upload",
    );
  } catch (err) {
    await r2(`${base}?uploadId=${encodeURIComponent(uploadId)}`, { method: "DELETE" }).catch(() => {});
    throw err;
  } finally {
    await fh.close();
  }
}

/**
 * Save something we just wrote to disk: to R2 when it's set up (then the disk copy goes),
 * otherwise it simply stays on disk. If R2 fails, the disk copy is kept and served.
 */
export async function store(key: string, type: string) {
  if (!client) return;
  try {
    await putFromDisk(localPath(key), key, type);
    await rm(localPath(key), { force: true });
  } catch (err) {
    console.error(`[blobs] keeping ${key} on disk:`, err);
  }
}

/** Delete it everywhere. */
export async function remove(key: string) {
  await rm(localPath(key), { force: true });
  if (client) await r2(endpoint(MEDIA_BUCKET, key), { method: "DELETE" }).catch(() => {});
}

/**
 * A response that serves the file: from disk if it's still here, else a redirect to a
 * signed R2 link (valid 1 hour, or `expires` seconds) with the type and download name we choose.
 * A long link isn't cached as a redirect: each new load should get a fresh signature.
 */
export async function serve(
  key: string,
  opts: { type: string; disposition?: string; headers?: HeadersInit; expires?: number; local: () => Promise<Response> },
): Promise<Response | null> {
  if (existsSync(localPath(key))) return opts.local();
  if (!client) return null;
  const url = new URL(endpoint(MEDIA_BUCKET, key));
  const expires = opts.expires ?? 3600;
  url.searchParams.set("X-Amz-Expires", String(expires));
  url.searchParams.set("response-content-type", opts.type);
  url.searchParams.set("response-cache-control", "private, max-age=3000");
  if (opts.disposition) url.searchParams.set("response-content-disposition", opts.disposition);
  const signed = await client.sign(url.toString(), { method: "GET", aws: { signQuery: true } });
  return new Response(null, {
    status: 302,
    headers: { Location: signed.url, "Cache-Control": expires > 3600 ? "no-store" : "private, max-age=3000" },
  });
}

/**
 * Fetch an object from R2 here on the server and pass it through (no redirect). Used for
 * bytes the browser must read with fetch(): encrypted files are decrypted by the page,
 * and a cross-origin redirect to R2 would be blocked (the bucket has no CORS rule).
 */
/** An object from R2, or just part of it ("bytes=0-65535"): only those bytes are downloaded. */
export async function r2Object(key: string, range?: string | null): Promise<Response | null> {
  if (!client) return null;
  const res = await r2(endpoint(MEDIA_BUCKET, key), { method: "GET", ...(range ? { headers: { Range: range } } : {}) });
  if (!res.ok) return null;
  return res;
}

/** Stream a disk file, with an optional byte range. */
export const diskStream = (key: string, range?: { start: number; end: number }) => createReadStream(localPath(key), range);

/* ------------------------------------------------------------------ */
/* Moving what's already on disk into R2 (runs once R2 is configured)   */
/* ------------------------------------------------------------------ */

let moving = false;

/** Copy every file still on disk to R2, one at a time, and free the disk as it goes. */
export async function moveDiskToR2(typeOf: (key: string) => string) {
  if (!client || moving) return;
  moving = true;
  let moved = 0;
  try {
    for (const folder of ["avatars", "stickers", "files", "movies", "posters", "stories", "wallpapers"]) {
      const dir = path.join(/*turbopackIgnore: true*/ DATA_DIR, folder);
      const names = await readdir(/*turbopackIgnore: true*/ dir).catch(() => [] as string[]);
      for (const name of names) {
        if (name.startsWith(".")) continue;
        const key = `${folder}/${name}`;
        try {
          await putFromDisk(localPath(key), key, typeOf(key));
          await rm(localPath(key), { force: true });
          moved++;
        } catch (err) {
          console.error(`[blobs] couldn't move ${key}, will retry next start:`, err);
        }
      }
    }
    if (moved) console.log(`[blobs] moved ${moved} files to R2`);
  } finally {
    moving = false;
  }
}

/* ------------------------------------------------------------------ */
/* Backups                                                             */
/* ------------------------------------------------------------------ */

/** Put a backup file in the backups bucket. */
export const backupPut = (file: string, key: string) => putFromDisk(file, key, "application/gzip", BACKUP_BUCKET);

/** Backup object keys under a prefix (up to 1000, enough for years of nightly ones). */
export async function backupList(prefix: string): Promise<string[]> {
  if (!client) return [];
  const res = await ok(await r2(`${endpoint(BACKUP_BUCKET)}?list-type=2&prefix=${encodeURIComponent(prefix)}`), "list");
  return [...(await res.text()).matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]);
}

export async function backupDelete(key: string) {
  if (client) await r2(endpoint(BACKUP_BUCKET, key), { method: "DELETE" }).catch(() => {});
}
