"use client";

import { useState } from "react";
import { CloseIcon } from "./icons";
import { active, cancelUpload, dismissDone, retryUpload, useUploads, type UploadJob } from "./upload-manager";

const mb = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${Math.round(n / 1024 ** 2)} MB`);

function eta(j: UploadJob) {
  if (!j.bytesPerSec || j.status !== "uploading") return "";
  const s = (j.file.size - j.sent - j.inFlight) / j.bytesPerSec;
  if (s < 60) return "under a minute left";
  if (s < 3600) return `${Math.round(s / 60)} min left`;
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min left`;
}

export const progressOf = (j: UploadJob) => (j.status === "done" || j.status === "processing" ? 1 : Math.min(1, (j.sent + j.inFlight) / j.file.size));

/** One upload: name, bar, state, and Retry / Cancel. */
export function UploadRow({ job: j, showTitle }: { job: UploadJob; showTitle?: boolean }) {
  const p = progressOf(j);
  const state =
    j.status === "done"
      ? "Added"
      : j.status === "processing"
        ? "Finishing…"
        : j.status === "failed"
          ? "Stopped"
          : j.status === "waiting"
            ? "Waiting"
            : j.status === "retrying"
              ? "Reconnecting"
              : `${Math.floor(p * 100)}%`;
  return (
    <div className="py-2">
      <div className="flex items-center gap-2 text-[13px]">
        <span className="min-w-0 flex-1 truncate">
          {showTitle && <span className="font-semibold">{j.movieTitle} · </span>}
          {j.season ? <span className="text-white/60">S{j.season}E{j.episode} · </span> : null}
          <span className="text-white/80">{j.file.name}</span>
        </span>
        <span className={`shrink-0 tabular-nums ${j.status === "failed" ? "text-red-400" : j.status === "done" ? "text-emerald-400" : "text-white/60"}`}>{state}</span>
      </div>
      {j.status !== "done" && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${j.status === "failed" ? "bg-red-400" : j.status === "retrying" ? "bg-amber-400" : "bg-[var(--accent)]"} ${j.status === "processing" ? "animate-pulse" : ""}`}
            style={{ width: `${Math.max(2, p * 100)}%` }}
          />
        </div>
      )}
      <div className="mt-1 flex items-center gap-3 text-[11.5px] text-white/45">
        <span className="min-w-0 flex-1 truncate">
          {j.note ?? (j.status === "uploading" ? [`${mb(j.sent + j.inFlight)} of ${mb(j.file.size)}`, eta(j)].filter(Boolean).join(" · ") : mb(j.file.size))}
        </span>
        {j.status === "failed" && (
          <button type="button" onClick={() => retryUpload(j.key)} className="font-semibold text-white">
            Retry
          </button>
        )}
        {j.status !== "done" && j.status !== "processing" && (
          <button type="button" onClick={() => cancelUpload(j.key)} className="text-white/60">
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Floating progress for background movie uploads, on every screen. A small pill that opens
 * into the list. Hidden when nothing is uploading.
 */
export function UploadTray() {
  const jobs = useUploads((s) => s.jobs);
  const [open, setOpen] = useState(false);
  if (!jobs.length) return null;

  const busy = jobs.filter((j) => j.status !== "done" && j.status !== "failed");
  const failed = jobs.filter((j) => j.status === "failed").length;
  const total = busy.reduce((n, j) => n + j.file.size, 0);
  const done = busy.reduce((n, j) => n + progressOf(j) * j.file.size, 0);
  const pct = total ? Math.floor((done / total) * 100) : 100;
  const label = busy.length
    ? `Uploading ${busy.length} video${busy.length > 1 ? "s" : ""} · ${pct}%`
    : failed
      ? `${failed} upload${failed > 1 ? "s" : ""} stopped`
      : `Upload${jobs.length > 1 ? "s" : ""} finished`;
  const reconnecting = busy.some((j) => j.status === "retrying");

  return (
    <div className="pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),10px)] z-[85] flex justify-center px-3 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:top-auto">
      <div className="pointer-events-auto w-full max-w-sm overflow-hidden rounded-2xl bg-ui-raised/95 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur-xl">
        <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${failed && !busy.length ? "bg-red-400" : reconnecting ? "animate-pulse bg-amber-400" : busy.length ? "animate-pulse bg-[var(--accent)]" : "bg-emerald-400"}`}
          />
          <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">
            {label}
            {reconnecting && <span className="text-amber-300"> · reconnecting</span>}
          </span>
          <span className="text-[12px] text-white/50">{open ? "Hide" : "Show"}</span>
          {!busy.length && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Close"
              onClick={(e) => {
                e.stopPropagation();
                dismissDone();
              }}
              className="grid h-6 w-6 place-items-center rounded-full bg-white/10"
            >
              <CloseIcon className="h-3 w-3" />
            </span>
          )}
        </button>
        {busy.length > 0 && !open && (
          <div className="h-1 bg-white/10">
            <div className="h-full bg-[var(--accent)] transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
        )}
        {open && (
          <div className="max-h-[50dvh] divide-y divide-white/10 overflow-y-auto border-t border-white/10 px-4 pb-2">
            {jobs.map((j) => (
              <UploadRow key={j.key} job={j} showTitle />
            ))}
            {active(jobs) && <p className="py-2 text-[11.5px] text-white/40">Keep deChat open until uploads finish. You can use the rest of the app meanwhile.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
