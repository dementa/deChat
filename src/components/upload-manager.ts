"use client";

import { create } from "zustand";

/**
 * Background movie uploads. Lives outside any screen, so a manager can start uploads and
 * keep using the app; the <UploadTray /> shows progress everywhere.
 *
 * Each file goes up in 8 MB pieces (see src/server/movie-uploads.ts). Anything that can
 * heal on its own (no connection, timeouts, a server restart, a dropped piece) is retried
 * with growing waits, forever while the app is open, picking up from the last piece the
 * server has. Only problems retrying can't fix (title deleted, format refused, signed out)
 * stop an upload, and even then "Retry" resumes from where it stopped.
 */

// Pieces start at 8 MB, halve (down to 1 MB) when the connection is too slow to send one in
// time, and grow back when it's fast, so weak mobile data still makes progress.
const CHUNK_MAX = 8 * 1024 * 1024;
const CHUNK_MIN = 1024 * 1024;
const PIECE_TIMEOUT_MS = 3 * 60_000;
const MAX_WAIT_MS = 30_000;

export type JobStatus = "waiting" | "uploading" | "retrying" | "processing" | "done" | "failed";

export type UploadJob = {
  key: string;
  movieId: string;
  movieTitle: string;
  file: File;
  season: number;
  episode: number;
  uploadId?: string;
  sent: number; // bytes the server has confirmed
  inFlight: number; // bytes of the current piece already on the wire
  status: JobStatus;
  note?: string; // "No connection, retrying in 8s", errors, …
  bytesPerSec?: number;
};

type Store = {
  jobs: UploadJob[];
  /** Bumped when a video finishes, so open screens can reload the title. */
  finished: Record<string, number>;
};

export const useUploads = create<Store>(() => ({ jobs: [], finished: {} }));

const patch = (key: string, p: Partial<UploadJob>) =>
  useUploads.setState((s) => ({ jobs: s.jobs.map((j) => (j.key === key ? { ...j, ...p } : j)) }));
const job = (key: string) => useUploads.getState().jobs.find((j) => j.key === key);

/** The type the server expects; Windows often reports "" for .mkv/.mov. */
export function videoType(file: File) {
  const t = file.type.toLowerCase();
  if (/^video\/(mp4|webm|quicktime|x-matroska|ogg)$/.test(t)) return t;
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  return (
    { mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", mkv: "video/x-matroska", webm: "video/webm", ogv: "video/ogg" } as Record<
      string,
      string
    >
  )[ext] ?? null;
}

export function addUploads(items: { movieId: string; movieTitle: string; file: File; season: number; episode: number }[]) {
  const added: UploadJob[] = items.map((it) => ({
    ...it,
    key: `${it.movieId}:${it.file.name}:${it.file.size}:${it.file.lastModified}`,
    sent: 0,
    inFlight: 0,
    status: "waiting",
  }));
  useUploads.setState((s) => {
    // The same file picked again replaces a stopped/finished copy, and never doubles up a live one.
    const live = new Set(s.jobs.filter((j) => j.status !== "failed" && j.status !== "done").map((j) => j.key));
    const fresh = added.filter((a) => !live.has(a.key));
    const freshKeys = new Set(fresh.map((a) => a.key));
    return { jobs: [...s.jobs.filter((j) => !freshKeys.has(j.key)), ...fresh] };
  });
  pump();
}

export function updateJob(key: string, p: { season?: number; episode?: number }) {
  if (job(key)?.status === "waiting") patch(key, p);
}

export function retryUpload(key: string) {
  if (job(key)?.status === "failed") {
    patch(key, { status: "waiting", note: undefined });
    pump();
  }
}

const aborts = new Map<string, () => void>();

export async function cancelUpload(key: string) {
  const j = job(key);
  if (!j || j.status === "processing") return;
  aborts.get(key)?.();
  useUploads.setState((s) => ({ jobs: s.jobs.filter((x) => x.key !== key) }));
  if (j.uploadId) await fetch(`/api/movies/uploads/${j.uploadId}`, { method: "DELETE" }).catch(() => {});
  pump();
}

export function dismissDone() {
  useUploads.setState((s) => ({ jobs: s.jobs.filter((j) => j.status !== "done") }));
}

/* ------------------------------------------------------------------ */
/* The worker: one file at a time, pieces in order                     */
/* ------------------------------------------------------------------ */

let running = false;

function pump() {
  if (running || typeof window === "undefined") return;
  const next = useUploads.getState().jobs.find((j) => j.status === "waiting");
  if (!next) return void releaseWakeLock();
  running = true;
  void keepAwake();
  run(next.key).finally(() => {
    running = false;
    pump();
  });
}

class Stop extends Error {} // give up on this job (not retryable)
class Gone extends Error {} // the job was cancelled

/** Wait, or wake early when the connection comes back. */
function pause(ms: number, key: string) {
  return new Promise<void>((resolve) => {
    let left = Math.ceil(ms / 1000);
    const tick = setInterval(() => {
      left -= 1;
      const j = job(key);
      if (!j) return done();
      if (left > 0 && j.status === "retrying") patch(key, { note: `${navigator.onLine ? "Connection problem" : "No connection"}, retrying in ${left}s` });
      if (left <= 0) done();
    }, 1000);
    const online = () => done();
    window.addEventListener("online", online);
    function done() {
      clearInterval(tick);
      window.removeEventListener("online", online);
      resolve();
    }
  });
}

type Reply = { status: number; body: Record<string, unknown> };

/** One HTTP request. Network failures and timeouts come back as status 0. */
function send(method: string, url: string, body: Document | XMLHttpRequestBodyInit | null, key: string, onProgress?: (n: number) => void) {
  return new Promise<Reply>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.timeout = PIECE_TIMEOUT_MS;
    if (typeof body === "string") xhr.setRequestHeader("Content-Type", "application/json");
    else if (body) xhr.setRequestHeader("Content-Type", "application/octet-stream");
    if (onProgress) xhr.upload.onprogress = (e) => onProgress(e.loaded);
    const fail = () => resolve({ status: 0, body: {} });
    xhr.onerror = fail;
    xhr.ontimeout = fail;
    xhr.onabort = () => reject(new Gone());
    xhr.onload = () => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(xhr.responseText);
      } catch {}
      resolve({ status: xhr.status, body: parsed });
    };
    aborts.set(key, () => xhr.abort());
    xhr.send(body);
  });
}

const retryable = (s: number) => s === 0 || s === 408 || s === 425 || s === 429 || s >= 500;

/** Keep asking until we get an answer retrying can't improve on. */
async function persist(key: string, attempt: () => Promise<Reply>, phase: "uploading" | "processing" = "uploading"): Promise<Reply> {
  for (let tries = 0; ; tries++) {
    if (!job(key)) throw new Gone();
    const r = await attempt();
    if (!retryable(r.status)) {
      if (tries) patch(key, { status: phase, note: phase === "processing" ? "Finishing on the server…" : undefined });
      return r;
    }
    const wait = Math.min(MAX_WAIT_MS, 1000 * 2 ** Math.min(tries, 5)) * (0.75 + Math.random() * 0.5);
    patch(key, { status: "retrying", note: navigator.onLine ? "Connection problem, retrying…" : "No connection, waiting…" });
    await pause(wait, key);
    if (!job(key)) throw new Gone();
  }
}

function stopFor(r: Reply, fallback: string): never {
  if (r.status === 401) throw new Stop("Signed out. Sign in again, then tap Retry.");
  throw new Stop(typeof r.body.error === "string" ? r.body.error : fallback);
}

/** Length and size from the file itself, for the player and the episode list. */
function probe(file: File): Promise<{ duration?: number; width?: number; height?: number }> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    let settled = false;
    const finish = (r: { duration?: number; width?: number; height?: number }) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve(r);
    };
    v.preload = "metadata";
    v.onloadedmetadata = () =>
      finish({ duration: Number.isFinite(v.duration) ? v.duration : undefined, width: v.videoWidth || undefined, height: v.videoHeight || undefined });
    v.onerror = () => finish({});
    setTimeout(() => finish({}), 8000);
    v.src = url;
  });
}

async function run(key: string) {
  try {
    let j = job(key)!;
    const type = videoType(j.file);
    if (!type) throw new Stop("This format can't play in browsers. Convert it to MP4 first.");
    patch(key, { status: "uploading", note: "Starting…" });

    // 1. Start (or find) the upload on the server.
    const meta = await probe(j.file);
    j = job(key)!;
    const started = await persist(key, () =>
      send(
        "POST",
        `/api/movies/${j.movieId}/uploads`,
        JSON.stringify({ name: j.file.name, type, size: j.file.size, season: j.season, episode: j.episode, ...meta }),
        key,
      ),
    );
    if (started.status !== 201) stopFor(started, "Couldn't start the upload");
    const upload = started.body.upload as { id: string; received: number; status: string };
    let sent = upload.received;
    patch(key, { uploadId: upload.id, sent, status: "uploading", note: sent ? "Resuming where it stopped" : undefined });

    // 2. Pieces, in order, from wherever the server is.
    let windowStart = Date.now();
    let windowBytes = 0;
    let chunk = CHUNK_MAX;
    while (sent < j.file.size) {
      let began = 0;
      const r = await persist(key, async () => {
        const piece = j.file.slice(sent, Math.min(sent + chunk, j.file.size));
        patch(key, { status: "uploading", inFlight: 0 });
        began = Date.now();
        const res = await send("PUT", `/api/movies/uploads/${upload.id}?offset=${sent}`, piece, key, (n) => patch(key, { inFlight: n }));
        // Timed out or dropped part-way: try a smaller piece next time.
        if (res.status === 0 && Date.now() - began > 20_000) chunk = Math.max(CHUNK_MIN, chunk / 2);
        return res;
      });
      if (r.status === 200 && Date.now() - began < 15_000) chunk = Math.min(CHUNK_MAX, chunk * 2);
      if (r.status === 200 || r.status === 409) {
        const got = Number(r.body.received);
        if (Number.isFinite(got)) {
          windowBytes += Math.max(0, got - sent);
          sent = got;
        }
        const secs = (Date.now() - windowStart) / 1000;
        const speed = secs > 2 ? windowBytes / secs : undefined;
        if (secs > 20) {
          windowStart = Date.now();
          windowBytes = 0;
        }
        patch(key, { sent, inFlight: 0, ...(speed ? { bytesPerSec: speed } : {}), note: undefined });
      } else stopFor(r, "The server refused a piece of the file");
    }

    // 3. Done sending: the server finishes in the background; wait for it.
    patch(key, { status: "processing", note: "Finishing on the server…", inFlight: 0 });
    for (;;) {
      const c = await persist(key, () => send("POST", `/api/movies/uploads/${upload.id}/complete`, null, key), "processing");
      if (c.status === 409) {
        // Pieces went missing (e.g. a server crash mid-write): send them again.
        patch(key, { status: "waiting", sent: Number(c.body.received) || 0 });
        return;
      }
      if (c.status !== 200) stopFor(c, "Couldn't finish the upload");
      break;
    }
    for (;;) {
      const s = await persist(key, () => send("GET", `/api/movies/uploads/${upload.id}`, null, key), "processing");
      if (s.status !== 200) stopFor(s, "Couldn't check the upload");
      const u = s.body.upload as { status: string; error?: string };
      if (u.status === "done") break;
      if (u.status === "failed") throw new Stop(u.error || "The server couldn't save this video");
      await new Promise((res) => setTimeout(res, 3000));
      if (!job(key)) throw new Gone();
    }
    patch(key, { status: "done", sent: j.file.size, note: undefined });
    useUploads.setState((s) => ({ finished: { ...s.finished, [j.movieId]: Date.now() } }));
  } catch (err) {
    if (err instanceof Gone) return;
    patch(key, { status: "failed", inFlight: 0, note: err instanceof Stop ? err.message : "Something went wrong. Tap Retry to continue." });
  } finally {
    aborts.delete(key);
  }
}

/* ------------------------------------------------------------------ */
/* Don't let the phone sleep or the tab close mid-upload               */
/* ------------------------------------------------------------------ */

let lock: WakeLockSentinel | null = null;

async function keepAwake() {
  try {
    if (!lock && "wakeLock" in navigator && document.visibilityState === "visible") {
      lock = await navigator.wakeLock.request("screen");
      lock.addEventListener("release", () => (lock = null));
    }
  } catch {}
}
function releaseWakeLock() {
  lock?.release().catch(() => {});
  lock = null;
}

export const active = (jobs: UploadJob[]) => jobs.some((j) => j.status === "waiting" || j.status === "uploading" || j.status === "retrying");

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    if (active(useUploads.getState().jobs)) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  // The wake lock drops when the app is hidden; take it again on return.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && running) void keepAwake();
  });
}
