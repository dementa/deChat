"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, CloseIcon, PlayFilledIcon, PlusIcon, SearchIcon, SparkleIcon, TrashIcon } from "./icons";

/* Shapes from /api/movies (src/server/movies.ts). */
type Video = {
  id: string;
  season: number;
  episode: number;
  title: string;
  name: string;
  size: number;
  duration: number | null;
  url: string;
  position: number | null;
};
type Title = {
  id: string;
  kind: "movie" | "series";
  title: string;
  year: number | null;
  genre: string;
  description: string;
  vj: string;
  rating: number | null;
  trailerUrl: string | null;
  poster: string | null;
  backdrop: string | null;
  posterUrl: string | null;
  tmdbId: number | null;
  published: boolean;
  videos: number;
  seasons: number;
  durationSeconds: number | null;
};
type Full = Title & { episodes: Video[] };
type Resume = { movieId: string; title: string; kind: string; poster: string | null; backdrop: string | null; video: Video; duration: number | null };
type Kind = "all" | "movies" | "series";
type Pagination = { page: number; totalPages: number; total: number };

const youtubeId = (url?: string | null) => url && /(?:v=|youtu\.be\/|embed\/)([\w-]{11})/.exec(url)?.[1];
const runtime = (s?: number | null) =>
  !s ? "" : s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}h ` : ""}${Math.round((s % 3600) / 60)}m`;
const epLabel = (v: Video) => (v.season ? `S${v.season} · E${v.episode}` : "");
const gb = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`);

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Failed (${res.status})`);
  return body as T;
}
const send = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** deChat's own movie library: browse, search, pick up where you stopped, and (admins) add titles. */
export function Movies() {
  const [kind, setKind] = useState<Kind>("all");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [items, setItems] = useState<Title[]>([]);
  const [resume, setResume] = useState<Resume[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [admin, setAdmin] = useState(false);
  const [tmdb, setTmdb] = useState(false);
  const [ai, setAi] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Full | "new" | null>(null);
  const [playing, setPlaying] = useState<{ movie: Full; video: Video } | null>(null);

  const key = `${kind}|${search}|${page}|${reload}`;
  const loading = done !== key && failed?.key !== key;
  const refresh = useCallback(() => {
    setPage(1);
    setReload((n) => n + 1);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(query.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    let live = true;
    api<{ items: Title[]; pagination: Pagination; admin: boolean; tmdb: boolean; ai: boolean; continue?: Resume[] }>(
      `/api/movies?type=${kind}&page=${page}&search=${encodeURIComponent(search)}`,
    ).then(
      (body) => {
        if (!live) return;
        setItems((prev) => {
          const next = page === 1 ? body.items : [...prev, ...body.items];
          return next.filter((t, i) => next.findIndex((x) => x.id === t.id) === i);
        });
        if (body.continue) setResume(body.continue);
        setPagination(body.pagination);
        setAdmin(body.admin);
        setTmdb(body.tmdb);
        setAi(body.ai);
        setDone(key);
      },
      (err: Error) => live && setFailed({ key, message: err.message }),
    );
    return () => {
      live = false;
    };
  }, [kind, search, page, key]);

  const more = pagination && pagination.page < pagination.totalPages;
  const showResume = resume.length > 0 && !search && kind === "all";

  const play = async (movieId: string, videoId?: string) => {
    try {
      const { movie } = await api<{ movie: Full }>(`/api/movies/${movieId}`);
      const video = movie.episodes.find((v) => v.id === videoId) ?? firstToPlay(movie);
      if (video) setPlaying({ movie, video });
    } catch {}
  };

  return (
    <div className="fixed inset-0 overflow-y-auto overscroll-contain bg-black text-white [-webkit-overflow-scrolling:touch]">
      <header className="sticky top-0 z-10 border-b border-white/10 bg-black/80 px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))] backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          <Link href="/" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10" aria-label="Back to chats">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <h1 className="min-w-0 flex-1 text-[20px] font-semibold leading-tight tracking-[-0.02em]">Movies</h1>
          {admin && (
            <button
              type="button"
              onClick={() => setEditing("new")}
              className="flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-[14px] font-semibold text-black"
            >
              <PlusIcon className="h-4 w-4" /> Add
            </button>
          )}
        </div>
        <div className="mx-auto mt-3 flex max-w-6xl flex-col gap-2 sm:flex-row">
          <div className="flex rounded-full bg-white/10 p-1 text-[13.5px] font-medium">
            {(["all", "movies", "series"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => k !== kind && (setKind(k), setPage(1), setItems([]), setPagination(null))}
                className={`flex-1 rounded-full px-4 py-1.5 capitalize sm:flex-none ${kind === k ? "bg-white text-black" : "text-white/70"}`}
              >
                {k}
              </button>
            ))}
          </div>
          <label className="flex flex-1 items-center gap-2 rounded-full bg-white/10 px-4">
            <SearchIcon className="h-4 w-4 text-white/50" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles or VJs"
              className="h-10 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-white/40"
              enterKeyHint="search"
            />
            {query && (
              <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="text-white/50">
                <CloseIcon className="h-4 w-4" />
              </button>
            )}
          </label>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-[max(24px,env(safe-area-inset-bottom))] pt-4">
        {showResume && (
          <section className="mb-6">
            <h2 className="mb-2 text-[15px] font-semibold">Continue watching</h2>
            <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
              {resume.map((r) => (
                <button key={r.movieId} type="button" onClick={() => play(r.movieId, r.video.id)} className="w-[220px] shrink-0 text-left">
                  <span className="relative block aspect-video overflow-hidden rounded-xl bg-white/10">
                    {r.backdrop && (
                      // eslint-disable-next-line @next/next/no-img-element -- poster links / our own poster route
                      <img src={r.backdrop} alt="" loading="lazy" className="h-full w-full object-cover" />
                    )}
                    <span className="absolute inset-0 grid place-items-center bg-black/25">
                      <PlayFilledIcon className="h-8 w-8 drop-shadow" />
                    </span>
                    <span className="absolute inset-x-0 bottom-0 h-1 bg-white/25">
                      <span
                        className="block h-full bg-[var(--accent)]"
                        style={{ width: `${Math.min(100, ((r.video.position ?? 0) / (r.duration || 1)) * 100)}%` }}
                      />
                    </span>
                  </span>
                  <span className="mt-1.5 block truncate text-[13px] font-medium">{r.title}</span>
                  <span className="block truncate text-[11.5px] text-white/50">
                    {[epLabel(r.video), r.duration ? `${runtime(r.duration - (r.video.position ?? 0))} left` : ""].filter(Boolean).join(" · ")}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {pagination && (
          <p className="mb-3 text-[12.5px] text-white/50">
            {pagination.total} title{pagination.total === 1 ? "" : "s"}
            {search ? ` for “${search}”` : ""}
          </p>
        )}
        <div className="grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
          {items.map((t) => (
            <button key={t.id} type="button" onClick={() => setOpenId(t.id)} className="min-w-0 text-left">
              <Poster title={t} />
              <span className="mt-1.5 block truncate text-[13px] font-medium">{t.title}</span>
              <span className="block truncate text-[11.5px] text-white/50">{[t.year, t.genre].filter(Boolean).join(" · ")}</span>
            </button>
          ))}
        </div>

        {failed?.key === key && (
          <div className="mt-8 text-center text-[14px] text-white/70">
            {failed.message}
            <button type="button" onClick={() => setReload((n) => n + 1)} className="ml-2 underline">
              Try again
            </button>
          </div>
        )}
        {!loading && failed?.key !== key && items.length === 0 && (
          <p className="mt-10 text-center text-white/50">
            {search ? "Nothing found." : admin ? "The library is empty. Tap Add to put up the first title." : "No titles yet."}
          </p>
        )}
        {(loading || more) && failed?.key !== key && (
          <div className="mt-6 flex justify-center">
            <button
              type="button"
              disabled={loading}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-full bg-white/10 px-5 py-2.5 text-[14px] font-medium disabled:opacity-60"
            >
              {loading ? "Loading…" : "Load more"}
            </button>
          </div>
        )}
      </main>

      {openId && !playing && !editing && (
        <Details
          id={openId}
          admin={admin}
          onClose={() => setOpenId(null)}
          onPlay={(movie, video) => setPlaying({ movie, video })}
          onEdit={setEditing}
          onChanged={refresh}
        />
      )}
      {editing && (
        <Editor
          initial={editing === "new" ? null : editing}
          tmdb={tmdb}
          ai={ai}
          onClose={() => setEditing(null)}
          onSaved={(m) => {
            setEditing(null);
            setOpenId(m.id);
            refresh();
          }}
          onDeleted={() => {
            setEditing(null);
            setOpenId(null);
            refresh();
          }}
        />
      )}
      {playing && (
        <Player
          movie={playing.movie}
          video={playing.video}
          onNext={(video) => setPlaying({ movie: playing.movie, video })}
          onClose={() => {
            setPlaying(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function Poster({ title: t }: { title: Title }) {
  return (
    <span className="relative block aspect-[2/3] overflow-hidden rounded-xl bg-white/10">
      {t.poster ? (
        // eslint-disable-next-line @next/next/no-img-element -- poster links / our own poster route
        <img src={t.poster} alt="" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <span className="grid h-full place-items-center p-2 text-center text-[13px] font-semibold text-white/60">{t.title}</span>
      )}
      {t.vj && (
        <span className="absolute left-1.5 top-1.5 max-w-[calc(100%-12px)] truncate rounded-full bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide">
          {t.vj}
        </span>
      )}
      {!t.published && <span className="absolute bottom-1.5 left-1.5 rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-black">DRAFT</span>}
      {t.videos === 0 && t.published && (
        <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold">Coming soon</span>
      )}
    </span>
  );
}

/** Next thing to play: where you stopped, else the first episode (or the movie). */
function firstToPlay(m: Full) {
  const started = m.episodes.filter((v) => v.position && (!v.duration || v.position < v.duration - 120));
  return started[started.length - 1] ?? m.episodes[0];
}

function Details({
  id,
  admin,
  onClose,
  onPlay,
  onEdit,
  onChanged,
}: {
  id: string;
  admin: boolean;
  onClose: () => void;
  onPlay: (m: Full, v: Video) => void;
  onEdit: (m: Full) => void;
  onChanged: () => void;
}) {
  const [movie, setMovie] = useState<Full | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [trailer, setTrailer] = useState(false);
  const [season, setSeason] = useState<number | null>(null);
  const load = useCallback(
    () =>
      api<{ movie: Full }>(`/api/movies/${id}`).then(
        (b) => setMovie(b.movie),
        (e: Error) => setFailed(e.message),
      ),
    [id],
  );
  useEffect(() => {
    load();
  }, [load]);

  if (!movie)
    return (
      <Sheet onClose={onClose}>
        <p className="p-10 text-center text-white/60">{failed ?? "Loading…"}</p>
      </Sheet>
    );

  const t = movie;
  const next = firstToPlay(t);
  const seasons = [...new Set(t.episodes.map((v) => v.season))];
  const shownSeason = season ?? next?.season ?? seasons[0];
  const facts = [
    t.year,
    t.genre,
    t.kind === "series" ? `${t.seasons || 1} season${t.seasons > 1 ? "s" : ""} · ${t.episodes.length} episodes` : runtime(t.durationSeconds),
    t.rating ? `★ ${t.rating}` : null,
  ].filter(Boolean);
  const yt = youtubeId(t.trailerUrl);

  return (
    <Sheet onClose={onClose}>
      <div className="relative aspect-video w-full bg-white/5">
        {trailer && yt ? (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&playsinline=1&rel=0`}
            title="Trailer"
            className="h-full w-full"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        ) : (
          <>
            {t.backdrop && (
              // eslint-disable-next-line @next/next/no-img-element -- poster links / our own poster route
              <img src={t.backdrop} alt="" className="h-full w-full object-cover" />
            )}
            <span className="absolute inset-0 bg-gradient-to-t from-[#141414] via-transparent to-transparent" />
          </>
        )}
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-black/55">
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>
      <div className="px-5 pb-[max(20px,env(safe-area-inset-bottom))]">
        <h2 className="text-[24px] font-semibold leading-tight tracking-[-0.02em]">{t.title}</h2>
        <p className="mt-1 text-[13px] text-white/60">{facts.join(" · ")}</p>
        {t.vj && <p className="mt-1 text-[12.5px] font-medium text-[var(--accent-soft)]">Translated by {t.vj}</p>}
        <div className="mt-4 flex gap-2">
          {next ? (
            <button
              type="button"
              onClick={() => onPlay(t, next)}
              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-white py-3 text-[15px] font-semibold text-black"
            >
              <PlayFilledIcon className="h-4 w-4" />
              {next.position ? `Resume${next.season ? ` ${epLabel(next)}` : ""}` : t.kind === "series" ? `Play ${epLabel(next)}` : "Play"}
            </button>
          ) : (
            <p className="flex-1 rounded-full bg-white/10 py-3 text-center text-[14px] text-white/60">Coming soon</p>
          )}
          {yt && (
            <button type="button" onClick={() => setTrailer((v) => !v)} className="flex-1 rounded-full bg-white/12 py-3 text-[15px] font-semibold">
              {trailer ? "Hide trailer" : "Trailer"}
            </button>
          )}
        </div>
        {t.description && <p className="mt-4 text-[14px] leading-relaxed text-white/75">{t.description}</p>}

        {t.kind === "series" && t.episodes.length > 0 && (
          <div className="mt-5">
            {seasons.length > 1 && (
              <div className="mb-2 flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
                {seasons.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSeason(s)}
                    className={`shrink-0 rounded-full px-3 py-1 text-[13px] font-medium ${s === shownSeason ? "bg-white text-black" : "bg-white/10"}`}
                  >
                    Season {s}
                  </button>
                ))}
              </div>
            )}
            <ul className="divide-y divide-white/10">
              {t.episodes
                .filter((v) => v.season === shownSeason)
                .map((v) => (
                  <li key={v.id} className="flex items-center gap-3 py-2.5">
                    <button type="button" onClick={() => onPlay(t, v)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10">
                        <PlayFilledIcon className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-medium">
                          {v.episode}. {v.title || `Episode ${v.episode}`}
                        </span>
                        <span className="block text-[12px] text-white/50">
                          {[runtime(v.duration), v.position ? "Started" : ""].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    </button>
                    {admin && <DeleteVideo movieId={t.id} video={v} onDone={() => (load(), onChanged())} />}
                  </li>
                ))}
            </ul>
          </div>
        )}

        {admin && (
          <div className="mt-6 rounded-2xl border border-white/10 p-4">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-[13px] font-semibold uppercase tracking-wide text-white/50">Admin</p>
              <button type="button" onClick={() => onEdit(t)} className="rounded-full bg-white/10 px-3 py-1.5 text-[13px] font-medium">
                Edit details
              </button>
            </div>
            {t.kind === "movie" &&
              t.episodes.map((v) => (
                <div key={v.id} className="mb-2 flex items-center gap-2 text-[13px] text-white/70">
                  <span className="min-w-0 flex-1 truncate">
                    {v.name} · {gb(v.size)}
                  </span>
                  <DeleteVideo movieId={t.id} video={v} onDone={() => (load(), onChanged())} />
                </div>
              ))}
            <Uploader movie={t} onUploaded={() => (load(), onChanged())} />
            {!t.published && (
              <button
                type="button"
                onClick={async () => {
                  await api(`/api/movies/${t.id}`, send("PATCH", { published: true }));
                  load();
                  onChanged();
                }}
                className="mt-3 w-full rounded-full bg-[var(--accent)] py-2.5 text-[14px] font-semibold text-black"
              >
                Publish — show it to everyone
              </button>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}

function DeleteVideo({ movieId, video, onDone }: { movieId: string; video: Video; onDone: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (!sure) return setSure(true);
        await api(`/api/movies/${movieId}/videos/${video.id}`, { method: "DELETE" }).catch(() => {});
        onDone();
      }}
      onBlur={() => setSure(false)}
      className={`shrink-0 rounded-full px-2.5 py-1.5 text-[12px] font-medium ${sure ? "bg-red-500 text-white" : "bg-white/10 text-white/70"}`}
      aria-label="Delete video"
    >
      {sure ? "Delete?" : <TrashIcon className="h-3.5 w-3.5" />}
    </button>
  );
}

/** Read length and size from a video file without playing it. */
function probe(file: File): Promise<{ duration?: number; width?: number; height?: number }> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    const finish = (r: { duration?: number; width?: number; height?: number }) => {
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

/** "Show.S02E05.mp4" / "2x05" / "Episode 5" → season/episode. */
function guessEpisode(name: string): { season?: number; episode?: number } {
  const se = /s(\d{1,2})[ ._-]?e(\d{1,3})/i.exec(name) ?? /\b(\d{1,2})x(\d{1,3})\b/i.exec(name);
  if (se) return { season: Number(se[1]), episode: Number(se[2]) };
  const ep = /(?:ep(?:isode)?)[ ._-]?(\d{1,3})/i.exec(name);
  return ep ? { episode: Number(ep[1]) } : {};
}

type Job = { file: File; season: number; episode: number; progress: number; error?: string; done?: boolean };

function Uploader({ movie, onUploaded }: { movie: Full; onUploaded: () => void }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const busy = useRef(false);
  const series = movie.kind === "series";
  const lastSeason = movie.episodes.at(-1)?.season || 1;
  const lastEpisode = movie.episodes.filter((v) => v.season === lastSeason).at(-1)?.episode || 0;

  const pick = (files: FileList | null) => {
    if (!files?.length) return;
    let ep = lastEpisode;
    const added = [...files]
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((file) => {
        const g = guessEpisode(file.name);
        ep = g.episode ?? ep + 1;
        return { file, season: g.season ?? lastSeason, episode: ep, progress: 0 };
      });
    setJobs((j) => [...j.filter((x) => !x.done), ...added]);
  };

  // Upload one at a time, in order.
  useEffect(() => {
    if (busy.current) return;
    const i = jobs.findIndex((j) => !j.done && !j.error && j.progress === 0);
    if (i < 0) return;
    busy.current = true;
    const job = jobs[i];
    const update = (patch: Partial<Job>) => setJobs((all) => all.map((j) => (j === job || j.file === job.file ? { ...j, ...patch } : j)));
    update({ progress: 0.001 });
    (async () => {
      const meta = await probe(job.file);
      await new Promise<void>((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `/api/movies/${movie.id}/videos`);
        xhr.setRequestHeader("Content-Type", job.file.type || "video/mp4");
        xhr.setRequestHeader("X-File-Name", encodeURIComponent(job.file.name));
        xhr.setRequestHeader("X-Season", String(job.season));
        xhr.setRequestHeader("X-Episode", String(job.episode));
        if (meta.duration) xhr.setRequestHeader("X-Duration", String(meta.duration));
        if (meta.width) xhr.setRequestHeader("X-Width", String(meta.width));
        if (meta.height) xhr.setRequestHeader("X-Height", String(meta.height));
        xhr.upload.onprogress = (e) => e.lengthComputable && update({ progress: Math.max(0.001, e.loaded / e.total) });
        xhr.onload = () => {
          if (xhr.status < 300) {
            update({ done: true, progress: 1 });
            onUploaded();
          } else {
            let msg = `Failed (${xhr.status})`;
            try {
              msg = JSON.parse(xhr.responseText).error ?? msg;
            } catch {}
            update({ error: msg });
          }
          resolve();
        };
        xhr.onerror = () => (update({ error: "Connection lost" }), resolve());
        xhr.send(job.file);
      });
      busy.current = false;
      setJobs((j) => [...j]); // look for the next one
    })();
  }, [jobs, movie.id, onUploaded]);

  return (
    <div>
      <label className="flex cursor-pointer items-center justify-center gap-2 rounded-full bg-white/10 py-2.5 text-[14px] font-medium">
        <PlusIcon className="h-4 w-4" />
        {series ? "Upload episodes" : movie.episodes.length ? "Replace / add video" : "Upload the movie"}
        <input
          type="file"
          accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.m4v,.mov,.webm,.mkv"
          multiple={series}
          className="hidden"
          onChange={(e) => (pick(e.target.files), (e.target.value = ""))}
        />
      </label>
      <p className="mt-1.5 text-center text-[11.5px] text-white/40">MP4 (H.264/AAC) plays everywhere · up to 8 GB each · keep this page open</p>
      {jobs.length > 0 && (
        <ul className="mt-3 space-y-2">
          {jobs.map((j) => (
            <li key={j.file.name + j.file.size} className="text-[12.5px]">
              <div className="flex items-center gap-2">
                {series && !j.done && j.progress === 0 ? (
                  <span className="flex shrink-0 items-center gap-1 text-white/60">
                    S
                    <input
                      type="number"
                      min={1}
                      value={j.season}
                      onChange={(e) => setJobs((all) => all.map((x) => (x === j ? { ...x, season: Number(e.target.value) || 1 } : x)))}
                      className="w-10 rounded bg-white/10 px-1 text-white"
                    />
                    E
                    <input
                      type="number"
                      min={1}
                      value={j.episode}
                      onChange={(e) => setJobs((all) => all.map((x) => (x === j ? { ...x, episode: Number(e.target.value) || 1 } : x)))}
                      className="w-12 rounded bg-white/10 px-1 text-white"
                    />
                  </span>
                ) : (
                  series && <span className="shrink-0 text-white/60">{`S${j.season}E${j.episode}`}</span>
                )}
                <span className="min-w-0 flex-1 truncate text-white/80">{j.file.name}</span>
                <span className={`shrink-0 ${j.error ? "text-red-400" : "text-white/50"}`}>
                  {j.error ?? (j.done ? "✓" : j.progress >= 1 ? "Processing…" : j.progress > 0 ? `${Math.floor(j.progress * 100)}%` : gb(j.file.size))}
                </span>
              </div>
              {!j.done && !j.error && j.progress > 0 && (
                <div className="mt-1 h-1 overflow-hidden rounded bg-white/10">
                  <div className="h-full bg-[var(--accent)] transition-[width]" style={{ width: `${j.progress * 100}%` }} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Make a JPEG poster at most 600px wide from any image the browser can open. */
async function toJpeg(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 600 / img.width);
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Couldn't read the image"))), "image/jpeg", 0.85));
}

type Form = {
  kind: "movie" | "series";
  title: string;
  year: string;
  genre: string;
  vj: string;
  rating: string;
  description: string;
  trailerUrl: string;
  posterUrl: string;
  backdropUrl: string;
  tmdbId: number | null;
  published: boolean;
};

function Editor({
  initial,
  tmdb,
  ai,
  onClose,
  onSaved,
  onDeleted,
}: {
  initial: Full | null;
  tmdb: boolean;
  ai: boolean;
  onClose: () => void;
  onSaved: (m: Full) => void;
  onDeleted: () => void;
}) {
  const [f, setF] = useState<Form>(() => ({
    kind: initial?.kind ?? "movie",
    title: initial?.title ?? "",
    year: initial?.year ? String(initial.year) : "",
    genre: initial?.genre ?? "",
    vj: initial?.vj ?? "",
    rating: initial?.rating != null ? String(initial.rating) : "",
    description: initial?.description ?? "",
    trailerUrl: initial?.trailerUrl ?? "",
    posterUrl: initial?.posterUrl ?? "",
    backdropUrl: initial?.backdrop && initial.backdrop !== initial.poster ? initial.backdrop : "",
    tmdbId: initial?.tmdbId ?? null,
    published: initial?.published ?? false,
  }));
  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [lookup, setLookup] = useState("");
  const [hits, setHits] = useState<{ tmdbId: number; kind: "movie" | "series"; title: string; year: number | null; poster: string | null }[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sureDelete, setSureDelete] = useState(false);
  const [writing, setWriting] = useState(false);
  const set = (patch: Partial<Form>) => setF((x) => ({ ...x, ...patch }));

  useEffect(() => {
    if (!tmdb || lookup.trim().length < 2) return;
    const t = setTimeout(() => {
      api<{ results: typeof hits }>(`/api/movies/tmdb?q=${encodeURIComponent(lookup.trim())}`).then(
        (b) => setHits(b.results),
        () => setHits([]),
      );
    }, 350);
    return () => clearTimeout(t);
  }, [lookup, tmdb]);

  const fill = async (h: (typeof hits)[number]) => {
    setHits([]);
    setLookup("");
    try {
      const { details: d } = await api<{ details: Record<string, string | number | null> }>(`/api/movies/tmdb?id=${h.tmdbId}&kind=${h.kind}`);
      setF((x) => ({
        ...x,
        kind: h.kind,
        title: String(d.title ?? x.title),
        year: d.year ? String(d.year) : x.year,
        genre: String(d.genre || x.genre),
        description: String(d.description || x.description),
        rating: d.rating != null ? String(d.rating) : x.rating,
        trailerUrl: String(d.trailerUrl || x.trailerUrl),
        posterUrl: String(d.posterUrl || x.posterUrl),
        backdropUrl: String(d.backdropUrl || x.backdropUrl),
        tmdbId: h.tmdbId,
      }));
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  /** Ask the AI to fill in the details from the title (and anything typed already). */
  const aiFill = async () => {
    if (!f.title.trim()) return setErr("Type the title first, then tap ✨");
    setWriting(true);
    setErr(null);
    try {
      const { suggestion: s } = await api<{
        suggestion: { found: boolean; title: string; kind: "movie" | "series"; year: number | null; genre: string; rating: number | null; description: string };
      }>("/api/movies/ai", send("POST", { title: f.title, kind: f.kind, year: f.year, notes: f.description }));
      setF((x) => ({
        ...x,
        title: s.found ? s.title || x.title : x.title,
        kind: initial?.episodes.length ? x.kind : s.kind,
        year: s.year ? String(s.year) : x.year,
        genre: s.genre || x.genre,
        rating: s.rating != null ? String(s.rating) : x.rating,
        description: s.description || x.description,
      }));
      if (!s.found) setErr("The AI didn't recognise this exact title, so check the details before saving.");
    } catch (e) {
      setErr((e as Error).message);
    }
    setWriting(false);
  };

  const save = async () => {
    if (!f.title.trim()) return setErr("Give it a title");
    setBusy(true);
    setErr(null);
    try {
      const body = {
        ...f,
        year: f.year || null,
        rating: f.rating || null,
      };
      let { movie } = initial
        ? await api<{ movie: Full }>(`/api/movies/${initial.id}`, send("PATCH", body))
        : await api<{ movie: Full }>("/api/movies", send("POST", body));
      if (posterFile) {
        const jpeg = await toJpeg(posterFile);
        await api(`/api/movies/${movie.id}/poster`, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: jpeg });
        ({ movie } = await api<{ movie: Full }>(`/api/movies/${movie.id}`));
      }
      onSaved(movie);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const input = "h-11 w-full rounded-xl bg-white/10 px-3 text-[15px] outline-none placeholder:text-white/35 focus:bg-white/15";
  return (
    <Sheet onClose={onClose}>
      <div className="px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[20px] font-semibold">{initial ? "Edit title" : "Add a title"}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full bg-white/10">
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {tmdb && (
          <div className="relative mb-4">
            <input value={lookup} onChange={(e) => setLookup(e.target.value)} placeholder="Find on TMDB to fill in details…" className={input} />
            {hits.length > 0 && lookup.trim().length >= 2 && (
              <ul className="absolute inset-x-0 top-12 z-10 max-h-72 overflow-y-auto rounded-xl bg-[#222] shadow-xl">
                {hits.map((h) => (
                  <li key={`${h.kind}${h.tmdbId}`}>
                    <button type="button" onClick={() => fill(h)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-white/10">
                      {h.poster ? (
                        // eslint-disable-next-line @next/next/no-img-element -- TMDB thumbnail
                        <img src={h.poster} alt="" className="h-12 w-8 rounded object-cover" />
                      ) : (
                        <span className="h-12 w-8 rounded bg-white/10" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px]">{h.title}</span>
                        <span className="text-[12px] text-white/50">
                          {h.year ?? "—"} · {h.kind}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="space-y-3">
          <div className="flex rounded-full bg-white/10 p-1 text-[14px] font-medium">
            {(["movie", "series"] as const).map((k) => (
              <button
                key={k}
                type="button"
                disabled={!!initial?.episodes.length}
                onClick={() => set({ kind: k })}
                className={`flex-1 rounded-full py-1.5 capitalize ${f.kind === k ? "bg-white text-black" : "text-white/70"} disabled:opacity-60`}
              >
                {k}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder="Title" className={input} />
            {ai && (
              <button
                type="button"
                onClick={aiFill}
                disabled={writing}
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 text-[13.5px] font-semibold text-black disabled:opacity-60"
              >
                <SparkleIcon className="h-4 w-4" />
                {writing ? "Writing…" : "AI fill"}
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <input value={f.year} onChange={(e) => set({ year: e.target.value.replace(/\D/g, "").slice(0, 4) })} placeholder="Year" inputMode="numeric" className={input} />
            <input value={f.rating} onChange={(e) => set({ rating: e.target.value })} placeholder="Rating /10" inputMode="decimal" className={input} />
          </div>
          <input value={f.genre} onChange={(e) => set({ genre: e.target.value })} placeholder="Genre (e.g. Action, Drama)" className={input} />
          <input value={f.vj} onChange={(e) => set({ vj: e.target.value })} placeholder="VJ / translator (optional)" className={input} />
          <textarea
            value={f.description}
            onChange={(e) => set({ description: e.target.value })}
            placeholder="Description"
            rows={4}
            className={`${input} h-auto py-2.5`}
          />
          <input value={f.trailerUrl} onChange={(e) => set({ trailerUrl: e.target.value })} placeholder="YouTube trailer link (optional)" className={input} />
          <div className="flex items-center gap-3">
            {(posterFile || f.posterUrl || initial?.poster) && (
              // eslint-disable-next-line @next/next/no-img-element -- preview
              <img
                src={posterFile ? URL.createObjectURL(posterFile) : f.posterUrl || initial?.poster || ""}
                alt=""
                className="h-24 w-16 shrink-0 rounded-lg object-cover"
              />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              <input value={f.posterUrl} onChange={(e) => set({ posterUrl: e.target.value })} placeholder="Poster link (https://…)" className={input} />
              <label className="block cursor-pointer rounded-xl bg-white/10 px-3 py-2.5 text-center text-[13.5px]">
                {posterFile ? posterFile.name : "…or upload a poster image"}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => setPosterFile(e.target.files?.[0] ?? null)} />
              </label>
            </div>
          </div>
          <label className="flex items-center justify-between rounded-xl bg-white/10 px-3 py-3 text-[14.5px]">
            Published (everyone can see it)
            <input type="checkbox" checked={f.published} onChange={(e) => set({ published: e.target.checked })} className="h-5 w-5 accent-white" />
          </label>
        </div>

        {err && <p className="mt-3 text-[13.5px] text-red-400">{err}</p>}
        <button
          type="button"
          disabled={busy}
          onClick={save}
          className="mt-4 w-full rounded-full bg-white py-3 text-[15px] font-semibold text-black disabled:opacity-60"
        >
          {busy ? "Saving…" : initial ? "Save" : "Create — then upload the video"}
        </button>
        {initial && (
          <button
            type="button"
            onClick={async () => {
              if (!sureDelete) return setSureDelete(true);
              await api(`/api/movies/${initial.id}`, { method: "DELETE" }).catch(() => {});
              onDeleted();
            }}
            className={`mt-2 w-full rounded-full py-3 text-[14px] font-medium ${sureDelete ? "bg-red-500 text-white" : "text-red-400"}`}
          >
            {sureDelete ? "Tap again to delete the title and all its videos" : "Delete title"}
          </button>
        )}
      </div>
    </Sheet>
  );
}

function Sheet({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-stretch sm:justify-end" onClick={onClose}>
      <div
        className="side-sheet max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[28px] bg-[#141414] sm:rounded-[28px]"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

/** Full-screen player: resumes where you stopped, saves progress, rolls on to the next episode. */
function Player({ movie, video, onNext, onClose }: { movie: Full; video: Video; onNext: (v: Video) => void; onClose: () => void }) {
  const lastSaved = useRef(0);
  // Where playback is; kept here because the <video> is gone by the time we close.
  const at = useRef<{ t: number; d: number | null }>({ t: 0, d: null });
  const [error, setError] = useState(false);
  const idx = movie.episodes.findIndex((v) => v.id === video.id);
  const next = movie.kind === "series" ? movie.episodes[idx + 1] : undefined;

  const save = useCallback(
    (force = false) => {
      const { t, d } = at.current;
      if (!t) return;
      if (!force && Math.abs(t - lastSaved.current) < 10) return;
      lastSaved.current = t;
      const body = JSON.stringify({ videoId: video.id, position: t, duration: d });
      if (force && navigator.sendBeacon) navigator.sendBeacon("/api/movies/progress", new Blob([body], { type: "application/json" }));
      else fetch("/api/movies/progress", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
    },
    [video.id],
  );
  const track = (el: HTMLVideoElement) => (at.current = { t: el.currentTime, d: Number.isFinite(el.duration) ? el.duration : null });

  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && save(true);
    document.addEventListener("visibilitychange", onHide);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => {
      save(true);
      at.current = { t: 0, d: null };
      lastSaved.current = 0;
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("keydown", esc);
    };
  }, [save, onClose]);

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-black">
      <div className="flex items-center gap-3 px-3 pb-2 pt-[max(8px,env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} aria-label="Back" className="grid h-10 w-10 place-items-center rounded-full bg-white/10">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold">{movie.title}</p>
          <p className="truncate text-[12px] text-white/50">
            {[epLabel(video), video.title, movie.vj && `VJ ${movie.vj}`].filter(Boolean).join(" · ") || "deChat Movies"}
          </p>
        </div>
        {next && (
          <button type="button" onClick={() => (save(true), onNext(next))} className="rounded-full bg-white/10 px-3 py-2 text-[12.5px] font-medium">
            Next: {epLabel(next)}
          </button>
        )}
      </div>
      {error ? (
        <div className="m-auto max-w-sm px-6 text-center text-[14px] text-white/70">
          This video can&apos;t play in this browser. MP4 (H.264 video, AAC sound) plays everywhere — ask an admin to re-upload it in that format.
        </div>
      ) : (
        <video
          key={video.id}
          src={video.url}
          controls
          autoPlay
          playsInline
          preload="auto"
          className="min-h-0 w-full flex-1 bg-black"
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            const at = video.position ?? 0;
            if (at > 5 && (!Number.isFinite(el.duration) || at < el.duration - 30)) el.currentTime = at;
          }}
          onTimeUpdate={(e) => (track(e.currentTarget), save())}
          onPause={(e) => (track(e.currentTarget), save(true))}
          onEnded={(e) => {
            track(e.currentTarget);
            save(true);
            if (next) onNext(next);
          }}
          onError={() => setError(true)}
        />
      )}
    </div>
  );
}
