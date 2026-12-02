"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "./chat-store";
import { useFileUrl } from "./secure";
import { fileKey } from "@/lib/e2e";
import { CloseIcon, FileIcon, HeadphonesIcon, SearchIcon, TvIcon } from "./icons";
import { clock, formatBytes } from "@/lib/format";
import type { FileMeta } from "@/lib/types";

export type MyFile = FileMeta & { createdAt: number; uploadedByMe: boolean };

type Filter = "all" | "visual" | "audio" | "docs";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "visual", label: "Photos & videos" },
  { id: "audio", label: "Music & voice" },
  { id: "docs", label: "Files" },
];

const kindOf = (t: string): Exclude<Filter, "all"> =>
  t.startsWith("image/") || t.startsWith("video/") ? "visual" : t.startsWith("audio/") ? "audio" : "docs";

/**
 * Everything I've uploaded or that was shared with me, to reuse in any chat or Duet
 * without uploading it again. `only: "playable"` shows songs and videos (for a Duet).
 */
export function MyFilesSheet({
  onPick,
  onClose,
  only,
  title = "My files",
}: {
  onPick: (file: MyFile) => void;
  onClose: () => void;
  only?: "playable";
  title?: string;
}) {
  const [files, setFiles] = useState<MyFile[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");

  useEffect(() => {
    api<{ files: MyFile[] }>("/api/me/files")
      // Encrypted files: their real name and key are only on devices that have opened them.
      .then(async (d) =>
        setFiles(
          (
            await Promise.all(
              d.files.map(async (f) => {
                if (!f.encrypted) return f;
                const k = await fileKey(f.id);
                return k ? { ...f, name: k.n, e2e: { k: k.k, i: k.i } } : null;
              }),
            )
          ).filter((f): f is MyFile => !!f),
        ),
      )
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (files ?? [])
      .filter((f) => !only || f.type.startsWith("audio/") || f.type.startsWith("video/"))
      .filter((f) => only || filter === "all" || kindOf(f.type) === filter)
      .filter((f) => !term || f.name.toLowerCase().includes(term));
  }, [files, filter, only, q]);

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-stretch sm:justify-end sm:p-0" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="side-sheet flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[28px] bg-ui-base text-white ring-1 ring-white/10 animate-[sheet-up_220ms_ease-out] sm:max-w-lg sm:rounded-[28px]"
      >
        <div className="flex shrink-0 items-center justify-between px-5 pb-1 pt-5">
          <div>
            <h2 className="text-[20px] font-semibold tracking-[-0.02em]">{title}</h2>
            <p className="text-[12px] text-white/50">Reuse anything without uploading it again</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.08]">
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="shrink-0 space-y-2.5 px-5 pb-3 pt-3">
          <label className="flex h-10 items-center gap-2 rounded-full bg-white/[0.06] px-4 ring-1 ring-white/10 focus-within:ring-white/30">
            <SearchIcon className="h-4 w-4 text-white/45" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by name"
              aria-label="Search files"
              className="w-full bg-transparent text-[13.5px] placeholder:text-white/35 focus:outline-none"
            />
          </label>
          {!only && (
            <div className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFilter(f.id)}
                  className={`h-8 shrink-0 rounded-full px-3.5 text-[12.5px] font-medium transition ${
                    filter === f.id ? "bg-white text-black" : "bg-white/[0.07] text-white/75 hover:bg-white/[0.12]"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="no-scrollbar min-h-[200px] flex-1 overflow-y-auto px-4 pb-[max(env(safe-area-inset-bottom),16px)]">
          {failed ? (
            <p className="py-10 text-center text-[13px] text-white/55">Couldn&apos;t load your files. Try again.</p>
          ) : !files ? (
            <p className="py-10 text-center text-[13px] text-white/55">Loading…</p>
          ) : shown.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-white/55">
              {files.length ? "Nothing matches." : "Files you send, receive or play in a Duet show up here."}
            </p>
          ) : (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {shown.map((f) => (
                <li key={f.id}>
                  <button
                    onClick={() => onPick(f)}
                    title={f.name}
                    className="group relative block aspect-square w-full overflow-hidden rounded-2xl bg-white/[0.06] text-left ring-1 ring-white/10 transition hover:ring-white/40 active:scale-[0.97]"
                  >
                    <Thumb file={f} />
                    <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-2 pb-1.5 pt-5">
                      <span className="block truncate text-[11px] font-medium">{f.name}</span>
                      <span className="block truncate text-[10px] text-white/60">
                        {f.duration ? clock(f.duration) : formatBytes(f.size)}
                        {f.uploadedByMe ? "" : " · shared with you"}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function Thumb({ file }: { file: MyFile }) {
  const url = useFileUrl(file);
  if (file.type.startsWith("image/")) {
    // eslint-disable-next-line @next/next/no-img-element -- private, auth-checked file
    return url ? <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span className="block h-full w-full animate-pulse bg-white/10" />;
  }
  const Icon = file.type.startsWith("video/") ? TvIcon : file.type.startsWith("audio/") ? HeadphonesIcon : FileIcon;
  return (
    <span className="grid h-full w-full place-items-center bg-gradient-to-br from-white/15 to-white/[0.03]">
      <Icon className="h-8 w-8 text-white/75" />
    </span>
  );
}
