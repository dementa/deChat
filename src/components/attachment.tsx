"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CloseIcon, DownloadIcon, FileIcon } from "./icons";
import { VideoPlayer } from "./video-player";
import { Download } from "lucide-react";
import { formatBytes } from "@/lib/format";
import { downloadFile, useFileUrl, useNearScreen } from "./secure";
import type { FileMeta } from "@/lib/types";


export const mediaKind = (type: string) =>
  /^image\/(png|jpeg|gif|webp|avif)$/.test(type)
    ? "image"
    : /^video\/(mp4|webm|quicktime|ogg)$/.test(type)
      ? "video"
      : type.startsWith("audio/")
        ? "audio"
        : "file";

/** Photos and videos get the edge-to-edge media bubble. */
export const isVisual = (file: FileMeta) => {
  const k = mediaKind(file.type);
  return k === "image" || k === "video";
};

/**
 * Bubble size for a photo/video, like WhatsApp: the real shape, kept within
 * sensible bounds so panoramas and tall screenshots don't blow up the chat.
 */
export function mediaBox(file: FileMeta) {
  const raw = file.width && file.height ? file.width / file.height : 4 / 3;
  const ratio = Math.min(Math.max(raw, 0.72), 1.9);
  return {
    width: ratio >= 1 ? "min(288px, 72vw)" : "min(236px, 62vw)",
    aspectRatio: String(ratio),
  };
}

/** Photo or video filling its bubble. `overlay` is drawn on top (e.g. the time). */
export function Media({
  file,
  localUrl,
  progress,
  sending,
  overlay,
}: {
  file: FileMeta;
  localUrl?: string;
  progress?: number;
  sending: boolean;
  overlay?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [duration, setDuration] = useState<number | null>(null);
  const kind = mediaKind(file.type);
  // Encrypted: photos are fetched and decrypted when they come near the screen; videos only
  // when tapped (the whole file has to come down before it can play).
  const [box, near] = useNearScreen<HTMLButtonElement>();
  const [wanted, setWanted] = useState(false);
  const lazyVideo = !!file.encrypted && !localUrl && kind === "video";
  const url = useFileUrl(file, localUrl, lazyVideo ? wanted : near);
  const uploading = sending && progress !== undefined;

  return (
    <>
      <button
        ref={box}
        type="button"
        onClick={() => {
          if (uploading) return;
          setWanted(true);
          setOpen(true);
        }}
        className="relative block w-full overflow-hidden rounded-[13px] bg-black/25"
        style={{ aspectRatio: mediaBox(file).aspectRatio }}
        aria-label={`Open ${kind === "video" ? "video" : "photo"} ${file.name}`}
      >
        {!url ? (
          lazyVideo && !wanted ? (
            <span className="absolute inset-0 grid place-items-center bg-gradient-to-br from-white/15 to-black/30">
              <span className="grid h-12 w-12 place-items-center rounded-full bg-black/45 ring-1 ring-white/25 backdrop-blur-sm">
                <svg viewBox="0 0 24 24" className="ml-0.5 h-5 w-5 fill-white" aria-hidden>
                  <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" />
                </svg>
              </span>
              {file.duration ? (
                <span className="absolute bottom-1.5 left-2 rounded-full bg-black/45 px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums">
                  {formatDuration(file.duration)}
                </span>
              ) : null}
            </span>
          ) : (
            <span className="absolute inset-0 grid place-items-center animate-pulse bg-white/10">
              {open && <span className="text-[11px] text-white/80">Loading…</span>}
            </span>
          )
        ) : kind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, auth-gated file; next/image can't proxy it
          <img src={url} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" draggable={false} />
        ) : (
          <>
            {/* First frame as the poster */}
            <video
              src={`${url}#t=0.1`}
              muted
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
            {!uploading && (
              <span className="absolute left-1/2 top-1/2 grid h-12 w-12 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/45 ring-1 ring-white/25 backdrop-blur-sm">
                <svg viewBox="0 0 24 24" className="ml-0.5 h-5 w-5 fill-white" aria-hidden>
                  <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" />
                </svg>
              </span>
            )}
            {duration !== null && Number.isFinite(duration) && (
              <span className="absolute bottom-1.5 left-2 rounded-full bg-black/45 px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums">
                {formatDuration(duration)}
              </span>
            )}
          </>
        )}

        {overlay && (
          <>
            <span className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/45 to-transparent" />
            <span className="absolute bottom-1.5 right-2">{overlay}</span>
          </>
        )}
        {uploading && (
          <span className="absolute inset-0 grid place-items-center bg-black/30">
            <Ring value={progress ?? 0} />
          </span>
        )}
      </button>
      {/* Portal: the bubble's blur/animation would otherwise trap a fixed overlay inside it. */}
      {open && url && createPortal(<Viewer file={file} url={url} kind={kind} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

/** Documents and audio: a compact card. */
export function FileCard({
  file,
  localUrl,
  progress,
  sending,
}: {
  file: FileMeta;
  localUrl?: string;
  progress?: number;
  sending: boolean;
}) {
  const uploading = sending && progress !== undefined;
  const audioUrl = useFileUrl(file, localUrl);

  if (mediaKind(file.type) === "audio") {
    return (
      <div className="w-[260px] max-w-full px-1 pt-1">
        <audio src={audioUrl} controls preload="metadata" className="h-10 w-full" />
        {uploading && <Bar value={progress ?? 0} />}
      </div>
    );
  }

  return (
    <a
      href={uploading || !file.id ? undefined : `/api/files/${file.id}?download`}
      download={file.name}
      onClick={(e) => {
        // Encrypted: the server only has ciphertext, so decrypt here and save that.
        if (!file.encrypted || uploading || !file.id) return;
        e.preventDefault();
        void downloadFile(file);
      }}
      className="flex w-[250px] max-w-full items-center gap-3 rounded-[11px] bg-black/20 px-3 py-2.5 transition hover:bg-black/30"
    >
      <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white/15">
        <FileIcon className="h-5 w-5" />
        <span className="absolute -bottom-1 rounded bg-white px-1 text-[8px] font-bold leading-[12px] text-black">{extension(file.name)}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{file.name}</span>
        <span className="block text-[11px] text-white/60">
          {uploading ? `Uploading ${Math.round((progress ?? 0) * 100)}%` : formatBytes(file.size)}
        </span>
        {uploading && <Bar value={progress ?? 0} />}
      </span>
      {!uploading && <DownloadIcon className="h-4 w-4 shrink-0 text-white/70" />}
    </a>
  );
}

const extension = (name: string) => (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? "file").toUpperCase();

function formatDuration(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

function Ring({ value }: { value: number }) {
  const c = 2 * Math.PI * 16;
  return (
    <svg viewBox="0 0 40 40" className="h-12 w-12 -rotate-90" aria-label={`Uploading ${Math.round(value * 100)}%`}>
      <circle cx="20" cy="20" r="16" fill="rgba(0,0,0,.45)" stroke="rgba(255,255,255,.25)" strokeWidth="3" />
      <circle
        cx="20"
        cy="20"
        r="16"
        fill="none"
        stroke="white"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.max(0.03, value))}
        className="transition-[stroke-dashoffset] duration-200"
      />
    </svg>
  );
}

function Bar({ value }: { value: number }) {
  return (
    <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-white/15">
      <span className="block h-full rounded-full bg-white transition-[width] duration-200" style={{ width: `${Math.round(value * 100)}%` }} />
    </span>
  );
}

/** Full-screen viewer for a photo or video. */
function Viewer({ file, url, kind, onClose }: { file: FileMeta; url: string; kind: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Videos: deChat's player (controls over the picture, floating window, full screen).
  if (kind === "video")
    return (
      <VideoPlayer
        src={url}
        title={file.name}
        onClose={onClose}
        right={
          file.id ? (
            <a
              href={file.encrypted ? url : `/api/files/${file.id}?download`}
              download={file.name}
              aria-label="Save"
              className="grid h-10 w-10 place-items-center rounded-full text-white/90 hover:bg-white/10"
            >
              <Download className="h-5 w-5" />
            </a>
          ) : null
        }
      />
    );

  return (
    <div className="keep-dark fixed inset-0 z-50 flex flex-col bg-black animate-[fade-in_150ms_ease-out]" onClick={onClose}>
      <div
        className="flex items-center justify-between gap-3 px-4 pb-3 pt-[max(env(safe-area-inset-top),14px)]"
        onClick={(e) => e.stopPropagation()}
      >
        <button onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full bg-white/10 hover:bg-white/20">
          <CloseIcon className="h-4 w-4" />
        </button>
        <p className="min-w-0 flex-1 truncate text-center text-[13px] text-white/70">{file.name}</p>
        {file.id ? (
          <a
            href={file.encrypted ? url : `/api/files/${file.id}?download`}
            download={file.name}
            aria-label="Save"
            className="grid h-10 w-10 place-items-center rounded-full bg-white/10 hover:bg-white/20"
          >
            <DownloadIcon className="h-4 w-4" />
          </a>
        ) : (
          <span className="w-10" />
        )}
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center pb-[max(env(safe-area-inset-bottom),16px)]">
        {kind === "video" ? (
          <video src={url} controls autoPlay playsInline className="h-full w-full object-contain" onClick={(e) => e.stopPropagation()} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- private, auth-gated file
          <img src={url} alt={file.name} className="h-full w-full object-contain" onClick={(e) => e.stopPropagation()} />
        )}
      </div>
    </div>
  );
}
