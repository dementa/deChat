"use client";

import { useEffect, useState } from "react";
import { api } from "./chat-store";
import { CloseIcon, PlayFilledIcon, SearchIcon } from "./icons";
import { clock } from "@/lib/format";

type Title = { id: string; kind: "movie" | "series"; title: string; year: number | null; poster: string | null; videos: number };
type Episode = { id: string; season: number; episode: number; title: string; duration: number | null };

/**
 * Pick a movie (or one episode of a series) from deChat Movies to watch in a Duet.
 * `onPick` gets the library video id.
 */
export function MoviePickerSheet({ onPick, onClose }: { onPick: (videoId: string, title: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [titles, setTitles] = useState<Title[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<{ title: Title; episodes: Episode[] } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      api<{ items: Title[] }>(`/api/movies?type=all&page=1&drafts=0&search=${encodeURIComponent(q.trim())}`)
        .then((d) => {
          setTitles(d.items.filter((x) => x.videos > 0));
          setFailed(false);
        })
        .catch(() => setFailed(true));
    }, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const choose = async (t: Title) => {
    try {
      const { movie } = await api<{ movie: { episodes: Episode[] } }>(`/api/movies/${t.id}`);
      if (movie.episodes.length === 1) return onPick(movie.episodes[0].id, t.title);
      if (movie.episodes.length) setOpen({ title: t, episodes: movie.episodes });
    } catch {
      setFailed(true);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-stretch sm:justify-end" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Watch a movie together"
        onClick={(e) => e.stopPropagation()}
        className="side-sheet flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[28px] bg-ui-base text-white ring-1 ring-white/10 animate-[sheet-up_220ms_ease-out] sm:max-w-lg sm:rounded-[28px]"
      >
        <div className="flex shrink-0 items-center justify-between px-5 pb-1 pt-5">
          <div className="min-w-0">
            <h2 className="truncate text-[20px] font-semibold tracking-[-0.02em]">{open ? open.title.title : "deChat Movies"}</h2>
            <p className="text-[12px] text-white/50">{open ? "Pick an episode to watch together" : "Watch together, in sync"}</p>
          </div>
          <button onClick={open ? () => setOpen(null) : onClose} aria-label={open ? "Back" : "Close"} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.08]">
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {!open && (
          <div className="shrink-0 px-5 pb-3 pt-3">
            <label className="flex h-10 items-center gap-2 rounded-full bg-white/[0.06] px-4 ring-1 ring-white/10 focus-within:ring-white/30">
              <SearchIcon className="h-4 w-4 text-white/45" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search movies and series"
                aria-label="Search movies"
                className="w-full bg-transparent text-[13.5px] placeholder:text-white/35 focus:outline-none"
              />
            </label>
          </div>
        )}

        <div className="no-scrollbar min-h-[220px] flex-1 overflow-y-auto px-4 pb-[max(env(safe-area-inset-bottom),16px)]">
          {open ? (
            <ul className="space-y-1 pt-2">
              {open.episodes.map((e) => (
                <li key={e.id}>
                  <button
                    onClick={() => onPick(e.id, `${open.title.title} · S${e.season} E${e.episode}`)}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-white/[0.07]"
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10">
                      <PlayFilledIcon className="ml-0.5 h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium">
                        S{e.season} · E{e.episode}
                        {e.title ? ` · ${e.title}` : ""}
                      </span>
                      {e.duration ? <span className="text-[11.5px] text-white/45">{clock(e.duration)}</span> : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : failed ? (
            <p className="py-10 text-center text-[13px] text-white/55">Couldn&apos;t load movies. Try again.</p>
          ) : !titles ? (
            <p className="py-10 text-center text-[13px] text-white/55">Loading…</p>
          ) : titles.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-white/55">{q ? "Nothing found." : "No movies yet."}</p>
          ) : (
            <ul className="grid grid-cols-3 gap-x-2.5 gap-y-3 sm:grid-cols-4">
              {titles.map((t) => (
                <li key={t.id}>
                  <button onClick={() => void choose(t)} className="group block w-full text-left active:scale-[0.97]">
                    <span className="block aspect-[2/3] overflow-hidden rounded-xl bg-white/[0.06] ring-1 ring-white/10 transition group-hover:ring-white/40">
                      {t.poster && (
                        // eslint-disable-next-line @next/next/no-img-element -- poster links / our own poster route
                        <img src={t.poster} alt="" loading="lazy" className="h-full w-full object-cover" />
                      )}
                    </span>
                    <span className="mt-1 block truncate text-[12.5px] font-medium">{t.title}</span>
                    <span className="block text-[11px] text-white/45">{[t.year, t.kind === "series" ? "Series" : null].filter(Boolean).join(" · ")}</span>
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
