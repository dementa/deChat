"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CloseIcon, PlayFilledIcon, PlusIcon, SparkleIcon, TrashIcon } from "./icons";
import { VideoPlayer } from "./video-player";
import { ArrowLeft as LArrowLeft, Check as LCheck, CircleCheck as LCircleCheck, Clapperboard as LClapperboard, Film as LFilm, House as LHome, Info as LInfo, Play as LPlay, Plus as LPlus, Search as LSearch, Star, Tv as LTv, Users as LUsers } from "lucide-react";
import { Swiper, SwiperSlide } from "swiper/react";
import { Autoplay, EffectFade } from "swiper/modules";
import type { Swiper as SwiperType } from "swiper";
import "swiper/css";
import "swiper/css/effect-fade";
import { addUploads, updateJob, useUploads, videoType } from "./upload-manager";
import { UploadRow } from "./upload-tray";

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
  backdropUrl?: string | null;
  backdropUploaded?: boolean;
  tmdbId: number | null;
  published: boolean;
  featured?: boolean;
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
  const [featured, setFeatured] = useState<Title[]>([]);
  const [searching, setSearching] = useState(false);
  const [myList, setMyList] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("dechat:mylist") ?? "[]") as string[];
    } catch {
      return [];
    }
  });
  const toggleList = (id: string) =>
    setMyList((l) => {
      const next = l.includes(id) ? l.filter((x) => x !== id) : [id, ...l].slice(0, 100);
      try {
        localStorage.setItem("dechat:mylist", JSON.stringify(next));
      } catch {}
      return next;
    });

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
    api<{ items: Title[]; pagination: Pagination; admin: boolean; tmdb: boolean; ai: boolean; continue?: Resume[]; featured?: Title[] }>(
      `/api/movies?type=${kind}&page=${page}&search=${encodeURIComponent(search)}`,
    ).then(
      (body) => {
        if (!live) return;
        setItems((prev) => {
          const next = page === 1 ? body.items : [...prev, ...body.items];
          return next.filter((t, i) => next.findIndex((x) => x.id === t.id) === i);
        });
        if (body.continue) setResume(body.continue);
        if (body.featured) setFeatured(body.featured);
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

  const setKindTo = (k: Kind) => k !== kind && (setKind(k), setPage(1), setItems([]), setPagination(null));
  const listed = useMemo(() => {
    const all = [...featured, ...items];
    return myList.map((id) => all.find((t) => t.id === id)).filter((t): t is Title => !!t);
  }, [myList, featured, items]);
  const rail = (active: boolean) =>
    `grid h-11 w-11 place-items-center rounded-xl transition ${active ? "bg-white/15 text-white" : "text-white/55 hover:bg-white/10 hover:text-white"}`;

  return (
    <div className="keep-dark fixed inset-0 overflow-y-auto overscroll-contain bg-[#0f171e] text-white [-webkit-overflow-scrolling:touch]">
      {/* Side rail (tablet/desktop) */}
      <nav className="fixed inset-y-0 left-0 z-30 hidden w-[68px] flex-col items-center gap-3 border-r border-white/[0.06] bg-[#0f171e]/90 pt-5 backdrop-blur md:flex">
        <Link href="/" aria-label="Back to chats" className={rail(false)}>
          <LArrowLeft className="h-5 w-5" />
        </Link>
        <span className="my-2 h-px w-8 bg-white/10" />
        <button type="button" aria-label="Search" onClick={() => setSearching((v) => !v)} className={rail(searching)}>
          <LSearch className="h-5 w-5" />
        </button>
        <button type="button" aria-label="Home" onClick={() => setKindTo("all")} className={rail(kind === "all" && !searching)}>
          <LHome className="h-5 w-5" />
        </button>
        <button type="button" aria-label="Movies" onClick={() => setKindTo("movies")} className={rail(kind === "movies")}>
          <LFilm className="h-5 w-5" />
        </button>
        <button type="button" aria-label="Series" onClick={() => setKindTo("series")} className={rail(kind === "series")}>
          <LTv className="h-5 w-5" />
        </button>
        {admin && (
          <button type="button" aria-label="Add a title" onClick={() => setEditing("new")} className={`${rail(false)} mt-auto mb-6`}>
            <LPlus className="h-5 w-5" />
          </button>
        )}
      </nav>

      {/* Top bar (phone) */}
      <div className="absolute inset-x-0 top-0 z-20 flex items-center gap-2 px-4 pt-[max(12px,env(safe-area-inset-top))] md:hidden">
        <Link href="/" className="grid h-10 w-10 place-items-center rounded-full bg-black/35 backdrop-blur" aria-label="Back to chats">
          <LArrowLeft className="h-5 w-5" />
        </Link>
        <span className="flex-1" />
        <button type="button" aria-label="Search" onClick={() => setSearching((v) => !v)} className="grid h-10 w-10 place-items-center rounded-full bg-black/35 backdrop-blur">
          <LSearch className="h-5 w-5" />
        </button>
        {admin && (
          <button type="button" aria-label="Add a title" onClick={() => setEditing("new")} className="grid h-10 w-10 place-items-center rounded-full bg-black/35 backdrop-blur">
            <LPlus className="h-5 w-5" />
          </button>
        )}
      </div>

      <main className="md:pl-[68px]">
        {!searching && kind === "all" && featured.length > 0 && (
          <Hero
            titles={featured}
            resume={resume}
            myList={myList}
            onToggleList={toggleList}
            onPlay={(id, videoId) => void play(id, videoId)}
            onInfo={setOpenId}
          />
        )}

        <div className={`relative z-10 px-4 pb-[max(28px,env(safe-area-inset-bottom))] md:px-12 ${!searching && kind === "all" && featured.length ? "-mt-6" : "pt-[max(64px,env(safe-area-inset-top))] md:pt-8"}`}>
          {/* Search */}
          {searching && (
            <label className="mx-auto mb-5 flex max-w-xl items-center gap-2 rounded-full bg-white/10 px-4 ring-1 ring-white/10">
              <LSearch className="h-4 w-4 text-white/50" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search titles or VJs"
                className="h-11 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-white/40"
                enterKeyHint="search"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="text-white/50">
                  <CloseIcon className="h-4 w-4" />
                </button>
              )}
            </label>
          )}

          {/* Chips */}
          <div className="mb-6 flex justify-center gap-2">
            {(["all", "movies", "series"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKindTo(k)}
                className={`h-9 rounded-lg px-4 text-[14px] font-medium transition ${kind === k ? "bg-white/20 text-white" : "text-white/70 hover:bg-white/10"}`}
              >
                {k === "all" ? "All" : k === "movies" ? "Movies" : "Series"}
              </button>
            ))}
          </div>

          {showResume && (
            <Row title="Continue watching">
              {resume.map((r) => (
                <button key={r.movieId} type="button" onClick={() => play(r.movieId, r.video.id)} className="group w-[250px] shrink-0 text-left sm:w-[290px]">
                  <span className="relative block aspect-video overflow-hidden rounded-lg bg-white/10 ring-1 ring-white/10 transition group-hover:ring-white/40">
                    {r.backdrop && (
                      // eslint-disable-next-line @next/next/no-img-element -- poster links / our own poster route
                      <img src={r.backdrop} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
                    )}
                    <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-3 pb-2.5 pt-8">
                      <span className="block truncate text-[14px] font-semibold">{r.title}</span>
                      <span className="block truncate text-[11.5px] text-white/65">
                        {[epLabel(r.video), r.duration ? `${runtime(r.duration - (r.video.position ?? 0))} left` : ""].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
                      <span className="block h-full bg-[#1a98ff]" style={{ width: `${Math.min(100, ((r.video.position ?? 0) / (r.duration || 1)) * 100)}%` }} />
                    </span>
                  </span>
                </button>
              ))}
            </Row>
          )}

          {!search && kind === "all" && listed.length > 0 && (
            <Row title="My list">
              {listed.map((t) => (
                <Landscape key={t.id} title={t} onClick={() => setOpenId(t.id)} />
              ))}
            </Row>
          )}

          <h2 className="mb-3 mt-2 text-[17px] font-semibold">
            {search ? `Results for “${search}”` : kind === "movies" ? "Movies" : kind === "series" ? "Series" : "Browse everything"}
            {pagination && <span className="ml-2 text-[13px] font-normal text-white/45">{pagination.total}</span>}
          </h2>
          <div className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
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
              {search ? "Nothing found." : admin ? "The library is empty. Tap + to put up the first title." : "No titles yet."}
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
        </div>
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

/** A row that scrolls sideways. */
function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-7">
      <h2 className="mb-2.5 text-[17px] font-semibold">{title}</h2>
      <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:-mx-12 md:px-12">{children}</div>
    </section>
  );
}

function Landscape({ title: t, onClick }: { title: Title; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="group w-[250px] shrink-0 text-left sm:w-[290px]">
      <span className="relative block aspect-video overflow-hidden rounded-lg bg-white/10 ring-1 ring-white/10 transition group-hover:ring-white/40">
        {(t.backdrop ?? t.poster) && (
          // eslint-disable-next-line @next/next/no-img-element -- poster links / our own poster route
          <img src={(t.backdrop ?? t.poster)!} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
        )}
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-3 pb-2.5 pt-8">
          <span className="block truncate text-[14px] font-semibold">{t.title}</span>
          <span className="block truncate text-[11.5px] text-white/65">{[t.year, t.genre].filter(Boolean).join(" · ")}</span>
        </span>
      </span>
    </button>
  );
}

/**
 * The big picture: featured classics, sliding on their own (Swiper, cross-fading every 7 s,
 * paused while the pointer is over it). Phones show the portrait poster full-bleed;
 * wider screens the landscape picture on the right, fading into the page on the left.
 */
function Hero({
  titles,
  resume,
  myList,
  onToggleList,
  onPlay,
  onInfo,
}: {
  titles: Title[];
  resume: Resume[];
  myList: string[];
  onToggleList: (id: string) => void;
  onPlay: (id: string, videoId?: string) => void;
  onInfo: (id: string) => void;
}) {
  const [active, setActive] = useState(0);
  const [trailer, setTrailer] = useState<string | null>(null); // YouTube id playing over everything
  const swiper = useRef<SwiperType | null>(null);
  const many = titles.length > 1;
  const showTrailer = (id: string | null) => {
    setTrailer(id);
    if (id) swiper.current?.autoplay?.stop();
    else if (many) swiper.current?.autoplay?.start();
  };

  return (
    <section className="relative h-[min(82vh,660px)] min-h-[480px] overflow-hidden">
      <Swiper
        modules={[Autoplay, EffectFade]}
        effect="fade"
        fadeEffect={{ crossFade: true }}
        speed={1200}
        loop={many}
        allowTouchMove={many}
        autoplay={many ? { delay: 7000, disableOnInteraction: false, pauseOnMouseEnter: true } : false}
        onSwiper={(s) => (swiper.current = s)}
        onSlideChange={(s) => setActive(s.realIndex)}
        className="h-full"
      >
        {titles.map((t, n) => (
          <SwiperSlide key={t.id} className="h-full bg-[#0f171e]">
            <HeroSlide
              t={t}
              label={n === 0 ? "#1 on deChat" : t.featured ? "Featured classic" : "Top rated"}
              r={resume.find((x) => x.movieId === t.id)}
              inList={myList.includes(t.id)}
              onToggleList={onToggleList}
              onPlay={onPlay}
              onInfo={onInfo}
              onTrailer={showTrailer}
            />
          </SwiperSlide>
        ))}
      </Swiper>

      {many && (
        <div className="absolute bottom-6 left-6 z-10 flex gap-1.5 md:bottom-10 md:left-12">
          {titles.map((x, n) => (
            <button
              key={x.id}
              type="button"
              aria-label={`Show ${x.title}`}
              onClick={() => swiper.current?.slideToLoop(n)}
              className={`h-1.5 rounded-full transition-all duration-500 ${n === active ? "w-6 bg-white" : "w-1.5 bg-white/35"}`}
            />
          ))}
        </div>
      )}

      {trailer && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/90 p-4 backdrop-blur-sm animate-[fade-in_250ms_ease-out]" onClick={() => showTrailer(null)}>
          <button type="button" onClick={() => showTrailer(null)} aria-label="Close trailer" className="absolute right-4 top-[max(16px,env(safe-area-inset-top))] grid h-10 w-10 place-items-center rounded-full bg-white/15">
            <CloseIcon className="h-5 w-5" />
          </button>
          <div className="aspect-video w-full max-w-5xl overflow-hidden rounded-xl bg-black shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${trailer}?autoplay=1&playsinline=1&rel=0`}
              title="Trailer"
              className="h-full w-full"
              allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
              allowFullScreen
            />
          </div>
        </div>
      )}
    </section>
  );
}

function HeroSlide({
  t,
  label,
  r,
  inList,
  onToggleList,
  onPlay,
  onInfo,
  onTrailer,
}: {
  t: Title;
  label: string;
  r: Resume | undefined;
  inList: boolean;
  onToggleList: (id: string) => void;
  onPlay: (id: string, videoId?: string) => void;
  onInfo: (id: string) => void;
  onTrailer: (youtubeId: string) => void;
}) {
  const wide = t.backdrop ?? t.poster;
  const yt = youtubeId(t.trailerUrl);
  const ready = t.videos > 0;
  const tall = t.poster ?? t.backdrop;
  const progress = r ? Math.min(100, ((r.video.position ?? 0) / (r.duration || 1)) * 100) : 0;
  return (
    <div className="relative h-full">
      {wide && (
        <picture>
          {tall && <source media="(max-width: 767px)" srcSet={tall} />}
          {/* eslint-disable-next-line @next/next/no-img-element -- poster links / our own picture routes */}
          <img
            src={wide}
            alt=""
            className="absolute inset-y-0 right-0 h-full w-full scale-100 object-cover transition-transform duration-[8000ms] ease-out md:w-[78%] md:[mask-image:linear-gradient(to_right,transparent,black_45%)] [.swiper-slide-active_&]:scale-[1.06]"
          />
        </picture>
      )}
      <div className="absolute inset-0 hidden bg-gradient-to-r from-[#0f171e] via-[#0f171e]/60 via-30% to-transparent to-70% md:block" />
      <div className="absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-[#0f171e] via-[#0f171e]/70 to-transparent md:h-2/5 md:via-transparent" />
      <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/40 to-transparent md:hidden" />

      <div className="relative flex h-full max-w-[560px] flex-col justify-end px-6 pb-14 md:justify-center md:px-12 md:pb-10">
        <p className="text-[14px] font-semibold text-[#3fb6ff]">{label}</p>
        <p className="mt-1.5 text-[11.5px] font-semibold uppercase tracking-[0.28em] text-white/80">{t.featured ? "deChat classic" : t.kind === "series" ? "Series" : "Movie"}</p>
        <h2 className="mt-2 text-[clamp(30px,5.2vw,58px)] font-black uppercase leading-[0.98] tracking-[0.06em] drop-shadow-lg">{t.title}</h2>
        {t.description && <p className="mt-4 line-clamp-2 max-w-[480px] text-[15px] leading-relaxed text-white/80">{t.description}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
          <LCircleCheck className="h-[18px] w-[18px] fill-[#1a98ff] text-[#0f171e]" aria-hidden />
          <span>Free on deChat</span>
          {t.year && <span className="rounded bg-white/15 px-1.5 py-0.5 text-[12px]">{t.year}</span>}
          {t.rating != null && <span className="inline-flex items-center gap-1 rounded bg-white/15 px-1.5 py-0.5 text-[12px]"><Star className="h-3 w-3" fill="currentColor" /> {t.rating}</span>}
          {t.durationSeconds ? <span className="rounded bg-white/15 px-1.5 py-0.5 text-[12px]">{runtime(t.durationSeconds)}</span> : null}
          {t.vj && <span className="rounded bg-white/15 px-1.5 py-0.5 text-[12px]">VJ {t.vj}</span>}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          {ready ? (
            <button
              type="button"
              onClick={() => onPlay(t.id, r?.video.id)}
              className="relative flex h-12 items-center gap-2.5 overflow-hidden rounded-full bg-white pl-5 pr-6 text-[15.5px] font-semibold text-black shadow-xl transition hover:bg-white/90 active:scale-[0.97]"
            >
              <LPlay className="h-5 w-5 fill-black" />
              {r ? `Resume${epLabel(r.video) ? ` ${epLabel(r.video).replace(" · ", " ")}` : ""}` : "Watch now"}
              {r && (
                <span className="absolute inset-x-5 bottom-1.5 h-[3px] overflow-hidden rounded-full bg-black/15">
                  <span className="block h-full bg-[#1a98ff]" style={{ width: `${progress}%` }} />
                </span>
              )}
            </button>
          ) : (
            <span className="flex h-12 items-center rounded-full bg-white/15 px-5 text-[15px] font-semibold text-white/75">Coming soon</span>
          )}
          {yt && (
            <button
              type="button"
              onClick={() => onTrailer(yt)}
              className="flex h-12 items-center gap-2 rounded-full bg-white/15 pl-4 pr-5 text-[15px] font-semibold backdrop-blur transition hover:bg-white/25 active:scale-[0.97]"
            >
              <LClapperboard className="h-[18px] w-[18px]" />
              Trailer
            </button>
          )}
          <button
            type="button"
            onClick={() => onToggleList(t.id)}
            aria-label={inList ? "Remove from My list" : "Add to My list"}
            className="grid h-12 w-12 place-items-center rounded-full bg-white/15 backdrop-blur transition hover:bg-white/25"
          >
            {inList ? <LCheck className="h-5 w-5" /> : <LPlus className="h-5 w-5" />}
          </button>
          <button
            type="button"
            onClick={() => onInfo(t.id)}
            aria-label="Details"
            className="grid h-12 w-12 place-items-center rounded-full bg-white/15 backdrop-blur transition hover:bg-white/25"
          >
            <LInfo className="h-5 w-5" />
          </button>
        </div>
      </div>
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

/**
 * Next thing to play: the furthest episode you've watched — resume it if unfinished,
 * else the one after it. Nothing watched (or all done): the first episode (or the movie).
 */
function firstToPlay(m: Full) {
  const done = (v: Video) => !!v.position && !!v.duration && v.position >= v.duration - 120;
  let i = -1;
  m.episodes.forEach((v, k) => v.position && (i = k));
  if (i < 0) return m.episodes[0];
  if (!done(m.episodes[i])) return m.episodes[i];
  return m.episodes[i + 1] ?? m.episodes[0];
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
  /** Watching together: pick a chat, then a Duet starts there with this video. */
  const [together, setTogether] = useState(false);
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
    t.rating ? `${t.rating}/10` : null,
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
            <span className="absolute inset-0 bg-gradient-to-t from-ui-field via-transparent to-transparent" />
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
        {next && (
          <button
            type="button"
            onClick={() => setTogether(true)}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-full bg-[#1a98ff] py-3 text-[15px] font-semibold text-white transition active:scale-[0.98]"
          >
            <LUsers className="h-[18px] w-[18px]" />
            Watch together{t.kind === "series" ? ` · ${epLabel(next).replace(" · ", " ")}` : ""}
          </button>
        )}
        {together && next && <WatchTogether videoId={next.id} title={t.title} onClose={() => setTogether(false)} />}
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

/** "Show.S02E05.mp4" / "2x05" / "Episode 5" → season/episode. */
function guessEpisode(name: string): { season?: number; episode?: number } {
  const se = /s(\d{1,2})[ ._-]?e(\d{1,3})/i.exec(name) ?? /\b(\d{1,2})x(\d{1,3})\b/i.exec(name);
  if (se) return { season: Number(se[1]), episode: Number(se[2]) };
  const ep = /(?:ep(?:isode)?)[ ._-]?(\d{1,3})/i.exec(name);
  return ep ? { episode: Number(ep[1]) } : {};
}

type Unfinished = { id: string; name: string; size: number; received: number; season: number; episode: number; status: string };

/**
 * Picks videos and hands them to the background uploader (upload-manager.ts), which keeps
 * going while the manager uses the rest of the app. Shows this title's uploads, and ones
 * left unfinished earlier (pick the same file again to carry on from where it stopped).
 */
function Uploader({ movie, onUploaded }: { movie: Full; onUploaded: () => void }) {
  const all = useUploads((s) => s.jobs);
  const jobs = useMemo(() => all.filter((j) => j.movieId === movie.id), [all, movie.id]);
  const finished = useUploads((s) => s.finished[movie.id]);
  const [unfinished, setUnfinished] = useState<Unfinished[]>([]);
  const [refused, setRefused] = useState<string[]>([]);
  const series = movie.kind === "series";
  const lastSeason = movie.episodes.at(-1)?.season || 1;
  const lastEpisode = movie.episodes.filter((v) => v.season === lastSeason).at(-1)?.episode || 0;

  // A video just finished: show it in the episode list.
  useEffect(() => {
    if (finished) onUploaded();
  }, [finished, onUploaded]);

  // Uploads left unfinished earlier (app closed, phone died, …).
  useEffect(() => {
    let live = true;
    api<{ uploads: Unfinished[] }>(`/api/movies/${movie.id}/uploads`).then(
      (b) => live && setUnfinished(b.uploads.filter((u) => u.status === "uploading" && u.received > 0)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [movie.id, finished]);

  const pick = (files: FileList | null) => {
    if (!files?.length) return;
    const ok = [...files].filter((f) => videoType(f));
    setRefused([...files].filter((f) => !videoType(f)).map((f) => f.name));
    let ep = Math.max(lastEpisode, ...jobs.filter((j) => j.season === lastSeason).map((j) => j.episode));
    addUploads(
      ok
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
        .map((file) => {
          const g = guessEpisode(file.name);
          ep = g.episode ?? ep + 1;
          return {
            movieId: movie.id,
            movieTitle: movie.title,
            file,
            season: series ? (g.season ?? lastSeason) : 0,
            episode: series ? ep : 0,
          };
        }),
    );
  };

  const waitingOn = unfinished.filter((u) => !jobs.some((j) => j.file.name === u.name && j.file.size === u.size));

  return (
    <div>
      <label className="flex cursor-pointer items-center justify-center gap-2 rounded-full bg-white/10 py-2.5 text-[14px] font-medium">
        <PlusIcon className="h-4 w-4" />
        {series ? "Upload episodes" : movie.episodes.length ? "Replace / add video" : "Upload the movie"}
        <input
          type="file"
          accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.m4v,.mov,.webm,.mkv"
          multiple
          className="hidden"
          onChange={(e) => (pick(e.target.files), (e.target.value = ""))}
        />
      </label>
      <p className="mt-1.5 text-center text-[11.5px] text-white/40">
        MP4 plays everywhere · up to 8 GB each · uploads keep going while you use the rest of deChat
      </p>
      {refused.length > 0 && (
        <p className="mt-2 rounded-xl bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">
          Can&apos;t upload {refused.join(", ")}: that format doesn&apos;t play in browsers. Convert it to MP4 first.
        </p>
      )}
      {waitingOn.map((u) => (
        <p key={u.id} className="mt-2 rounded-xl bg-amber-400/10 px-3 py-2 text-[12.5px] text-amber-200">
          {u.season ? `S${u.season}E${u.episode} · ` : ""}
          <b>{u.name}</b> stopped at {Math.floor((u.received / u.size) * 100)}%. Pick the same file again to continue from there.
        </p>
      ))}
      {jobs.length > 0 && (
        <div className="mt-2 divide-y divide-white/10">
          {jobs.map((j) =>
            series && j.status === "waiting" ? (
              <div key={j.key} className="flex items-center gap-2 py-2 text-[12.5px]">
                <span className="flex shrink-0 items-center gap-1 text-white/60">
                  S
                  <input
                    type="number"
                    min={1}
                    value={j.season}
                    onChange={(e) => updateJob(j.key, { season: Number(e.target.value) || 1 })}
                    className="w-10 rounded bg-white/10 px-1 text-white"
                  />
                  E
                  <input
                    type="number"
                    min={1}
                    value={j.episode}
                    onChange={(e) => updateJob(j.key, { episode: Number(e.target.value) || 1 })}
                    className="w-12 rounded bg-white/10 px-1 text-white"
                  />
                </span>
                <span className="min-w-0 flex-1 truncate text-white/80">{j.file.name}</span>
                <span className="text-white/50">Waiting</span>
              </div>
            ) : (
              <UploadRow key={j.key} job={j} />
            ),
          )}
        </div>
      )}
    </div>
  );
}

/** Make a JPEG at most `maxWidth` px wide from any image the browser can open. */
async function toJpeg(file: File, maxWidth: number): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, maxWidth / img.width);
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
  featured: boolean;
};

/** One picture slot in the editor: a preview in the right shape, a link, or an upload. */
function PicturePicker({
  label,
  hint,
  shape,
  file,
  link,
  current,
  onFile,
  onLink,
}: {
  label: string;
  hint: string;
  shape: string;
  file: File | null;
  link: string;
  current: string | null | undefined;
  onFile: (f: File | null) => void;
  onLink: (v: string) => void;
}) {
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  const src = preview || link || current || "";
  return (
    <div className="min-w-0">
      <p className="text-[13.5px] font-semibold">{label}</p>
      <p className="mb-1.5 truncate text-[11.5px] text-white/50">{hint}</p>
      <label className={`relative block cursor-pointer overflow-hidden rounded-xl bg-white/10 ring-1 ring-white/10 ${shape}`}>
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- preview
          <img src={src} alt="" className="h-full w-full object-cover" />
        ) : (
          <span className="absolute inset-0 grid place-items-center px-2 text-center text-[12.5px] text-white/55">Tap to upload</span>
        )}
        {src && <span className="absolute inset-x-0 bottom-0 bg-black/60 py-1 text-center text-[11.5px]">{file ? "New picture" : "Tap to change"}</span>}
        <input type="file" accept="image/*" className="hidden" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
      </label>
      <input
        value={link}
        onChange={(e) => onLink(e.target.value)}
        placeholder="…or a link (https://)"
        className="mt-2 h-9 w-full rounded-lg bg-white/10 px-2.5 text-[13px] outline-none placeholder:text-white/35 focus:bg-white/15"
      />
    </div>
  );
}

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
    backdropUrl: initial?.backdropUrl ?? "",
    tmdbId: initial?.tmdbId ?? null,
    published: initial?.published ?? false,
    featured: initial?.featured ?? false,
  }));
  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [backdropFile, setBackdropFile] = useState<File | null>(null);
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
    if (!f.title.trim()) return setErr("Type the title first, then tap the AI button");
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
      const uploads: [File | null, "poster" | "backdrop", number][] = [
        [posterFile, "poster", 800],
        [backdropFile, "backdrop", 1920],
      ];
      for (const [file, which, width] of uploads) {
        if (!file) continue;
        const jpeg = await toJpeg(file, width);
        await api(`/api/movies/${movie.id}/${which}`, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: jpeg });
      }
      if (posterFile || backdropFile) ({ movie } = await api<{ movie: Full }>(`/api/movies/${movie.id}`));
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
              <ul className="absolute inset-x-0 top-12 z-10 max-h-72 overflow-y-auto rounded-xl bg-ui-raised shadow-xl">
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
          <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3">
            <PicturePicker
              label="Portrait"
              hint="Posters, phone banner"
              shape="aspect-[2/3]"
              file={posterFile}
              link={f.posterUrl}
              current={initial?.poster}
              onFile={setPosterFile}
              onLink={(v) => set({ posterUrl: v })}
            />
            <PicturePicker
              label="Landscape"
              hint="Wide cards, desktop banner"
              shape="aspect-video"
              file={backdropFile}
              link={f.backdropUrl}
              current={initial?.backdropUploaded || initial?.backdropUrl ? initial.backdrop : null}
              onFile={setBackdropFile}
              onLink={(v) => set({ backdropUrl: v })}
            />
          </div>
          <label className="flex items-center justify-between rounded-xl bg-white/10 px-3 py-3 text-[14.5px]">
            Published (everyone can see it)
            <input type="checkbox" checked={f.published} onChange={(e) => set({ published: e.target.checked })} className="h-5 w-5 accent-white" />
          </label>
          <label className="flex items-center justify-between rounded-xl bg-white/10 px-3 py-3 text-[14.5px]">
            <span>
              Featured classic
              <span className="block text-[12px] text-white/50">Shown big at the top of Movies (add both pictures)</span>
            </span>
            <input type="checkbox" checked={f.featured} onChange={(e) => set({ featured: e.target.checked })} className="h-5 w-5 accent-white" />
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

type ChatRow = { id: string; kind?: "dm" | "group"; other: { id: string; name: string; avatar?: number | null } };

/**
 * Watch a movie with someone: pick a chat, a Duet starts there with this video, and you
 * land in it. Everyone in the chat gets the usual Duet invite and sees it in sync.
 */
function WatchTogether({ videoId, title, onClose }: { videoId: string; title: string; onClose: () => void }) {
  const [chats, setChats] = useState<ChatRow[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  useEffect(() => {
    api<{ conversations: ChatRow[] }>("/api/conversations").then(
      (d) => setChats(d.conversations),
      (e: Error) => setErr(e.message),
    );
  }, []);
  const start = async (c: ChatRow) => {
    setBusy(c.id);
    setErr(null);
    try {
      await api(`/api/conversations/${c.id}/duet`, send("POST", { action: "start", movie: videoId }));
      router.push(`/c/${c.id}/duet?join=1`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(null);
    }
  };
  const term = q.trim().toLowerCase();
  const shown = (chats ?? []).filter((c) => !term || c.other.name.toLowerCase().includes(term));
  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Watch together"
        className="flex max-h-[80dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] bg-ui-raised sm:rounded-[28px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-5">
          <div className="min-w-0">
            <h3 className="text-[19px] font-semibold">Watch together</h3>
            <p className="truncate text-[12.5px] text-white/55">Pick a chat to start {title} in a Duet</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10">
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="px-5 pb-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search chats"
            className="h-10 w-full rounded-full bg-white/10 px-4 text-[14px] outline-none placeholder:text-white/40"
          />
        </div>
        {err && <p className="px-5 pb-1 text-[13px] text-red-300">{err}</p>}
        <ul className="min-h-[160px] flex-1 overflow-y-auto px-3 pb-[max(16px,env(safe-area-inset-bottom))]">
          {!chats && !err && <li className="py-8 text-center text-[13px] text-white/50">Loading…</li>}
          {chats && shown.length === 0 && <li className="py-8 text-center text-[13px] text-white/50">No chats found.</li>}
          {shown.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void start(c)}
                className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left transition hover:bg-white/[0.07] disabled:opacity-60"
              >
                {c.kind !== "group" && c.other.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element -- our own avatar route
                  <img src={`/api/avatars/${c.other.id}?v=${c.other.avatar}`} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
                ) : (
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/15 text-[15px] font-semibold">{c.other.name.slice(0, 1).toUpperCase()}</span>
                )}
                <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{c.other.name}</span>
                <span className="text-[12.5px] font-semibold text-[#3fb6ff]">{busy === c.id ? "Starting…" : c.kind === "group" ? "Group" : "Start"}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Sheet({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-stretch sm:justify-end" onClick={onClose}>
      <div
        className="side-sheet max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[28px] bg-ui-field sm:rounded-[28px]"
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
  // A dropped connection mid-movie reloads the video and carries on from `at`; `n` counts tries.
  const [retry, setRetry] = useState<{ id: string; n: number; at: number } | null>(null);
  const tries = retry?.id === video.id ? retry.n : 0;
  const [failed, setFailed] = useState<{ id: string; format: boolean } | null>(null);
  const error = failed?.id === video.id ? failed : null;
  // Whether this video ever got as far as loading, i.e. the browser can play its format.
  const loaded = useRef(false);
  useEffect(() => {
    loaded.current = false;
  }, [video.id]);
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
    return () => {
      save(true);
      at.current = { t: 0, d: null };
      lastSaved.current = 0;
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [save]);

  return (
    <VideoPlayer
      videoKey={`${video.id}:${tries}:${retry?.id === video.id ? retry.at : 0}`}
      // A fresh query string on a retry skips any cached redirect and gets a new signed link.
      src={retry?.id === video.id ? `${video.url}?retry=${tries}-${Math.round(retry.at)}` : video.url}
      title={movie.title}
      sub={[epLabel(video), video.title, movie.vj && `VJ ${movie.vj}`].filter(Boolean).join(" · ") || "deChat Movies"}
      onClose={onClose}
      next={next ? { label: epLabel(next), onNext: () => (save(true), onNext(next)) } : undefined}
      error={
        error ? (
          <>
            {error.format
              ? "This video can't play in this browser. MP4 (H.264 video, AAC sound) plays everywhere — ask an admin to re-upload it in that format."
              : "Lost the connection to this video."}
            {!error.format && (
              <button
                type="button"
                onClick={() => (setFailed(null), setRetry({ id: video.id, n: 0, at: at.current.t }))}
                className="mx-auto mt-4 block rounded-full bg-white/15 px-5 py-2.5 text-[14px] font-medium text-white"
              >
                Try again
              </button>
            )}
          </>
        ) : undefined
      }
      videoProps={{
        onLoadedMetadata: (e) => {
          const v = e.currentTarget;
          loaded.current = true;
          if (retry?.id === video.id && retry.at) {
            v.currentTime = retry.at;
            return;
          }
          const resume = video.position ?? 0;
          if (resume > 5 && (!Number.isFinite(v.duration) || resume < v.duration - 30)) v.currentTime = resume;
        },
        onTimeUpdate: (e) => {
          track(e.currentTarget);
          save();
          // Playing smoothly again: a later hiccup gets a fresh set of tries.
          if (tries && e.currentTarget.currentTime > (retry?.at ?? 0) + 30) setRetry((r) => r && { ...r, n: 0 });
        },
        onPause: (e) => (track(e.currentTarget), save(true)),
        onEnded: (e) => {
          track(e.currentTarget);
          save(true);
          if (next) onNext(next);
        },
        onError: (e) => {
          const code = e.currentTarget.error?.code;
          if (code === MediaError.MEDIA_ERR_ABORTED) return;
          const t = e.currentTarget.currentTime || at.current.t;
          // Only "can't play this format" if it never loaded; anything later is the network.
          if (!loaded.current && code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED && tries >= 1) {
            setFailed({ id: video.id, format: true });
          } else if (tries < 3) {
            setTimeout(() => setRetry({ id: video.id, n: tries + 1, at: t }), tries * 1500);
          } else {
            setFailed({ id: video.id, format: !loaded.current && code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED });
          }
        },
      }}
    />
  );
}
