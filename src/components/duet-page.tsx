"use client";

import {
  BellRing,
  ChevronLeft,
  Clapperboard,
  Film,
  FolderOpen,
  GripVertical,
  Link as LinkIcon,
  ListPlus,
  LogOut,
  Maximize,
  MonitorPlay,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  Power,
  Shuffle,
  SkipForward,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from "lucide-react";
import { VideoBar } from "./video-bar";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Avatar } from "./avatar";
import { measure, uploadFile, useChat, useDuetPeople } from "./chat-store";
import { DuetScreen, primeYoutube, useDuet, useDuetClock, videoTools, warmYoutube } from "./duet";
import { youtubeId } from "@/lib/youtube";
import { useDuetPlayer } from "./stores";
import { RoomSheet } from "./room-sheets";
import { DuetLive, DuetTheater } from "./duet-theater";
import { MyFilesSheet } from "./my-files";
import { MoviePickerSheet } from "./movie-picker";
import { MusicLibrary } from "./music-player";
import { useSongMeta } from "./song-meta";

import { clock } from "@/lib/format";
import { LIMITS, type QueuedSong } from "@/lib/types";

const noop = () => () => {};
const pipSupported = () =>
  (typeof document !== "undefined" && "pictureInPictureEnabled" in document && document.pictureInPictureEnabled) ||
  (typeof HTMLVideoElement !== "undefined" && "webkitSupportsPresentationMode" in HTMLVideoElement.prototype);

type Upload = { key: string; name: string; progress: number; error?: string };

const SONG_EXT = /\.(mp3|m4a|aac|wav|ogg|opus|flac)$/i;
const VIDEO_EXT = /\.(mp4|m4v|mov|webm)$/i;
const VIDEO_TYPE: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm" };

/** The Duet player: now playing, controls, reactions, Up next, and adding songs/videos. */
export function DuetPage({ id }: { id: string }) {
  const { me, loaded, roomsLoaded, duets, duetLibrary, duetAction, loadDuet } = useChat();
  const { joined, needsTap, unlock, join, toggle, seek, leave } = useDuet();
  const { time, duration } = useDuetClock();
  // A 1:1 chat's other person, or everyone else in a group room.
  const { label, people, room, found } = useDuetPeople(id);
  const [roomSheet, setRoomSheet] = useState(false);
  /** deChat's own full screen (reactions stay on top of the video). */
  const [theater, setTheater] = useState(false);
  /** "My files": play a song/video that's already uploaded somewhere. */
  const [reusing, setReusing] = useState(false);
  /** deChat Movies: watch a library movie or episode together. */
  const [pickingMovie, setPickingMovie] = useState(false);
  const closeTheater = useCallback(() => setTheater(false), []);
  const duet = duets[id];
  const library = duetLibrary[id] ?? [];
  const mine = joined === id;
  const playing = mine && !!duet?.playing && !needsTap;
  const video = !!duet && duet.kind !== "audio";
  const youtube = duet?.kind === "youtube";
  const embed = duet?.kind === "embed";
  const mediaError = useDuetPlayer((s) => s.error);
  const [link, setLink] = useState("");
  const [linking, setLinking] = useState(false);

  const [uploads, setUploads] = useState<Upload[]>([]);
  const [notice, setNotice] = useState("");
  const [called, setCalled] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const canPip = useSyncExternalStore(noop, pipSupported, () => false);

  useEffect(() => {
    loadDuet(id).catch(() => {});
  }, [id, loadDuet]);

  // Arrived from "Watch together" in Movies (?join=1): join straight away. The tap that
  // started it still counts, so the browser lets it play with sound.
  const router = useRouter();
  const autoJoin = useSearchParams().get("join") === "1";
  const hasDuet = !!duet;
  useEffect(() => {
    if (!autoJoin || !hasDuet) return;
    if (joined !== id) join(id);
    router.replace(`/c/${id}/duet`);
  }, [autoJoin, hasDuet, joined, id, join, router]);

  // Have YouTube's player ready with the video you're about to play (a pasted link, or
  // the last one played here), so tapping Play starts it with sound straight away.
  const pastedId = youtubeId(link);
  const lastYoutube = library.find((m) => m.kind === "youtube")?.fileId;
  const warmId = pastedId ?? lastYoutube;
  useEffect(() => {
    if (warmId) warmYoutube(warmId);
  }, [warmId]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(t);
  }, [notice]);

  if (loaded && roomsLoaded && !found) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-white">
        <p className="text-lg font-semibold">Chat not found</p>
        <Link href="/" className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black">
          Back to chats
        </Link>
      </div>
    );
  }

  const firstOf = (u: { name: string }) => u.name.split(" ")[0];
  const here = people.filter((p) => duet?.listeners.includes(p.id));
  const away = people.filter((p) => !duet?.listeners.includes(p.id));
  const otherHere = here.length > 0;
  /** "Tracy" in a chat; "everyone" / "Tracy and 2 others" in a room. */
  const first = room ? (people.length === 1 ? firstOf(people[0]) : "everyone") : people[0] ? firstOf(people[0]) : "";
  const len = (mine && duration) || duet?.duration || 0;
  const shown = mine ? time : 0;
  const nameOf = (userId: string) => {
    if (userId === me.id) return "you";
    const u = people.find((p) => p.id === userId);
    return u ? firstOf(u) : "someone";
  };
  const verb = video ? "watching" : "listening";
  const hereLine = !otherHere
    ? `Waiting for ${first}…`
    : here.length === 1
      ? `${firstOf(here[0])} is ${verb}`
      : `${firstOf(here[0])} and ${here.length - 1} other${here.length > 2 ? "s" : ""} are ${verb}`;
  const all = room ? "everyone" : "both";
  /** Ring the people who aren't in yet. */
  const ringWho = room ? (away.length === 1 ? firstOf(away[0]) : `${away.length} others`) : first;

  /** Queue a song/video; if nothing is playing it starts, and this phone joins. */
  const queue = async (fileId: string, kind?: string) => {
    const wasIdle = !duets[id];
    await duetAction(
      id,
      kind === "youtube"
        ? { action: "queue", youtube: fileId }
        : kind === "link"
          ? { action: "queue", link: fileId }
          : kind === "movie"
            ? { action: "queue", movie: fileId }
            : { action: "queue", fileId },
    );
    if (wasIdle || !joined) join(id);
  };

  /** Paste any link — YouTube, a direct media URL, or an embeddable site. Plays now
   *  if nothing is on, otherwise joins Up next. The server resolves the kind. */
  const addLink = async () => {
    const value = link.trim();
    if (!value || linking) return;
    unlock();
    // Nothing on yet: start it inside this tap so the browser allows sound.
    const ytId = youtubeId(value);
    if (ytId && !duets[id]) primeYoutube(ytId);
    setLinking(true);
    try {
      const wasPlaying = !!duets[id];
      await queue(value, ytId ? "youtube" : "link");
      setLink("");
      if (wasPlaying) setNotice("Added to Up next");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Couldn't add that link");
    } finally {
      setLinking(false);
    }
  };

  const addFiles = async (files: File[]) => {
    for (const file of files) {
      const key = `${file.name}-${file.size}-${Math.random()}`;
      const fail = (error: string) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, error } : x)));
      setUploads((u) => [...u, { key, name: file.name, progress: 0 }]);
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      const isVideo = file.type.startsWith("video/") || VIDEO_EXT.test(file.name);
      const isSong = !isVideo && (file.type.startsWith("audio/") || SONG_EXT.test(file.name));
      if (!isVideo && !isSong) {
        fail("Not a song or video");
        continue;
      }
      if (file.size > (isVideo ? LIMITS.duetMax : LIMITS.fileMax)) {
        fail(isVideo ? "Over 2 GB" : "Over 25 MB");
        continue;
      }
      try {
        // Some phones hand over files with no type; the server only plays audio/video.
        const type = isVideo
          ? file.type.startsWith("video/") ? file.type : (VIDEO_TYPE[ext] ?? "video/mp4")
          : file.type.startsWith("audio/") ? file.type : "audio/mpeg";
        const typed = file.type === type ? file : new File([file], file.name, { type });
        const url = URL.createObjectURL(typed);
        const dims = await measure(typed, url);
        URL.revokeObjectURL(url);
        if (isVideo && !dims.width) {
          fail("This video can't play in the browser. Try MP4.");
          continue;
        }
        const meta = await uploadFile(
          id,
          typed,
          { id: "", name: file.name, type, size: file.size, ...dims },
          (p) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p } : x))),
          // Songs use the normal attachment upload; videos the big Duet one.
          isVideo ? `/api/conversations/${id}/duet/upload` : undefined,
        );
        await queue(meta.id);
        setUploads((u) => u.filter((x) => x.key !== key));
      } catch (e) {
        fail(e instanceof Error && e.message !== "Upload failed" ? e.message : "Couldn't upload");
      }
    }
  };

  /** Uploaded videos and Movies: the live player (controls, comments and reactions float over the picture). */
  const live = video && mine && !youtube && !embed && !theater;

  /** Add to the Duet: upload, my files, Movies, a YouTube link — as tiles. */
  const addControls = (
    <>
      <input
        ref={picker}
        type="file"
        multiple
        accept="audio/*,video/mp4,video/quicktime,video/webm,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac,.mp4,.m4v,.mov,.webm"
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) void addFiles(files);
        }}
      />
      <div className="grid grid-cols-3 gap-2">
        <Tile
          Icon={Upload}
          label="Upload"
          sub="Songs or videos"
          onClick={() => {
            unlock(); // this tap lets the first one start on its own after uploading
            picker.current?.click();
          }}
        />
        <Tile
          Icon={FolderOpen}
          label="My files"
          sub="Already shared"
          onClick={() => {
            unlock();
            setReusing(true);
          }}
        />
        <Tile
          Icon={Clapperboard}
          label="Movies"
          sub="deChat library"
          onClick={() => {
            unlock();
            setPickingMovie(true);
          }}
        />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void addLink();
        }}
        className="mt-2 flex h-12 items-center gap-2 rounded-2xl bg-white/[0.06] pl-3.5 pr-1.5 ring-1 ring-white/10 focus-within:ring-white/30"
      >
        <LinkIcon className="h-4 w-4 shrink-0 text-white/55" />
        <input
          value={link}
          onChange={(e) => setLink(e.target.value)}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (/youtu\.?be/i.test(text)) {
              e.preventDefault();
              setLink(text.trim());
            }
          }}
          inputMode="url"
          autoComplete="off"
          placeholder="Paste any link — YouTube, media, …"
          aria-label="YouTube link"
          className="min-w-0 flex-1 bg-transparent text-[14px] text-white outline-none placeholder:text-white/40"
        />
        <button type="submit" disabled={!link.trim() || linking} className="h-9 shrink-0 rounded-xl bg-white px-4 text-[13px] font-semibold text-black transition active:scale-95 disabled:opacity-40">
          {linking ? "Adding…" : duet ? "Add" : "Play"}
        </button>
      </form>
      <p className="mt-2 text-center text-[11px] text-white/40">MP4/MOV videos up to 2 GB · songs up to 25 MB · reuse anything already shared</p>
      {uploads.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {uploads.map((u) => (
            <li key={u.key} className="relative overflow-hidden rounded-xl bg-white/[0.06] px-3 py-2.5 ring-1 ring-white/10">
              {!u.error && <span className="absolute inset-y-0 left-0 bg-white/10 transition-[width]" style={{ width: `${Math.round(u.progress * 100)}%` }} />}
              <span className="relative flex items-center gap-2 text-[12.5px] text-white">
                <Upload className="h-3.5 w-3.5 shrink-0 text-white/50" />
                <span className="min-w-0 flex-1 truncate">{u.name}</span>
                {u.error ? (
                  <>
                    <span className="text-right text-red-300">{u.error}</span>
                    <button onClick={() => setUploads((all) => all.filter((x) => x.key !== u.key))} aria-label="Dismiss" className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-white/60">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <span className="tabular-nums text-white/55">{Math.round(u.progress * 100)}%</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  const sheets = (
    <>
      {roomSheet && room && <RoomSheet room={room} onClose={() => setRoomSheet(false)} />}
      {theater && mine && video && !embed && <DuetTheater id={id} onClose={closeTheater} />}
      {pickingMovie && (
        <MoviePickerSheet
          onClose={() => setPickingMovie(false)}
          onPick={(videoId) => {
            setPickingMovie(false);
            const wasPlaying = !!duets[id];
            queue(videoId, "movie")
              .then(() => wasPlaying && setNotice("Added to Up next"))
              .catch((e) => setNotice(e instanceof Error ? e.message : "Couldn't add that"));
          }}
        />
      )}
      {reusing && (
        <MyFilesSheet
          only="playable"
          title="Play from my files"
          onClose={() => setReusing(false)}
          onPick={(f) => {
            setReusing(false);
            const wasPlaying = !!duets[id];
            queue(f.id)
              .then(() => wasPlaying && setNotice("Added to Up next"))
              .catch((e) => setNotice(e instanceof Error ? e.message : "Couldn't add that"));
          }}
        />
      )}
    </>
  );

  const toast = notice && (
    <div className="fixed left-1/2 top-20 z-[80] -translate-x-1/2 rounded-full bg-black/80 px-4 py-2 text-xs text-white backdrop-blur animate-[pop-in_150ms_ease-out]">{notice}</div>
  );

  // Songs (or nothing on yet): deChat Music.
  if (!video) {
    return (
      <div className="relative h-full">
        <MusicLibrary
          id={id}
          library={library}
          people={people}
          me={me}
          backHref={`/c/${id}`}
          title={room ? room.name : label ? `with ${label}` : "Music"}
          onAdd={() => {
            unlock();
            picker.current?.click();
          }}
        >
          <div className="rounded-[24px] bg-[var(--m-panel)] p-4 text-white ring-1 ring-white/[0.06]">
            <p className="mb-3 text-[13px] font-semibold">Add to the Duet</p>
            {addControls}
          </div>
        </MusicLibrary>
        {toast}
        {sheets}
      </div>
    );
  }

  // Videos: deChat Watch — the live player up top, then what's next and what to add.
  const glass = "bg-white/[0.07] ring-1 ring-white/10";
  return (
    <div className="keep-dark relative h-full overflow-hidden bg-[#0b0b0c] text-white">
      {/* Soft glow of the picture behind everything */}
      <div aria-hidden className="pointer-events-none absolute -top-24 left-1/2 h-[420px] w-[140%] -translate-x-1/2 opacity-60 blur-3xl">
        <Thumb kind={duet.kind} fileId={duet.fileId} title={duet.title} className="h-full w-full" still />
      </div>
      <div className="relative flex h-full flex-col">
        <header className="flex shrink-0 items-center gap-3 px-4 pb-2 pt-[max(env(safe-area-inset-top),14px)] lg:px-6">
          <Link href={`/c/${id}`} aria-label="Back to chat" className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${glass} backdrop-blur-md`}>
            <ChevronLeft className="h-5 w-5" />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="text-[19px] font-semibold leading-tight tracking-[-0.02em]">Watch together</h1>
            <p className="truncate text-[12px] text-white/55">{room ? `${room.name} · ${room.members.length} people` : label ? `with ${label}` : " "}</p>
          </div>
          {people.length > 0 && (
            <button onClick={() => room && setRoomSheet(true)} disabled={!room} aria-label={room ? "People in this room" : undefined} className="flex shrink-0 -space-x-2" title={otherHere ? hereLine : undefined}>
              <Avatar user={me} size={30} className={`rounded-full ring-2 ring-[#0b0b0c] ${mine ? "" : "opacity-40"}`} />
              {[...here, ...away].slice(0, room ? 3 : 1).map((p) => (
                <Avatar key={p.id} user={p} size={30} className={`rounded-full ring-2 ring-[#0b0b0c] ${here.includes(p) ? "" : "opacity-40"}`} />
              ))}
            </button>
          )}
        </header>

        {toast}

        <div className="no-scrollbar flex-1 overflow-y-auto overscroll-contain px-4 pb-10 lg:px-6">
          <div className="mx-auto max-w-2xl">
            {/* The picture */}
            <div className="mt-2">
              {mine && theater ? (
                <div className="grid aspect-video w-full place-items-center rounded-[18px] bg-black text-[13px] text-white/60 ring-1 ring-white/10">
                  <span className="flex items-center gap-2">
                    <Maximize className="h-4 w-4" /> Playing full screen
                  </span>
                </div>
              ) : live ? (
                <DuetLive id={id} mode="inline" onExpand={() => setTheater(true)} />
              ) : mine ? (
                // YouTube / embeds: their own picture (nothing can float over it), our controls under it.
                <div>
                  <DuetScreen youtube={youtube} embed={embed} embedSrc={duet.fileId} className="aspect-video w-full rounded-[18px]" />
                  <div className={`mt-2.5 flex items-center gap-1 rounded-2xl px-1.5 py-1 ${glass}`}>
                    <button onClick={() => toggle(id)} aria-label={playing ? `Pause for ${all}` : `Play for ${all}`} className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-white/10">
                      {playing ? <Pause className="h-5 w-5" fill="currentColor" /> : <Play className="ml-0.5 h-5 w-5" fill="currentColor" />}
                    </button>
                    <span className="shrink-0 px-1 text-[11px] tabular-nums text-white/75">
                      {clock(shown)} / {len ? clock(len) : "–:––"}
                    </span>
                    <VideoBar time={shown} length={len} playing={playing} onCommit={(to) => seek(id, to)} />
                    {duet.queue.length > 0 && (
                      <button onClick={() => duetAction(id, { action: "next" }).catch(() => {})} aria-label="Next" className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-white/10">
                        <SkipForward className="h-[18px] w-[18px]" fill="currentColor" />
                      </button>
                    )}
                    {!embed && (
                      <button onClick={() => setTheater(true)} aria-label="Full screen" className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-white/10">
                        <Maximize className="h-[18px] w-[18px]" />
                      </button>
                    )}
                  </div>
                  {needsTap && duet.playing && <p className="mt-2 text-center text-[12px] text-white/60">Tap the video to start it on this device.</p>}
                </div>
              ) : (
                // Not watching on this device yet: a still from the video and a big Watch button.
                <button onClick={() => join(id)} className="group relative block aspect-video w-full overflow-hidden rounded-[18px] bg-black ring-1 ring-white/10">
                  <Thumb kind={duet.kind} fileId={duet.fileId} title={duet.title} className="absolute inset-0 h-full w-full transition duration-500 group-hover:scale-[1.02]" />
                  <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-black/20" />
                  <span className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-3">
                    <span className="grid h-16 w-16 place-items-center rounded-full bg-white text-black shadow-2xl transition group-active:scale-95">
                      <Play className="ml-1 h-7 w-7" fill="currentColor" />
                    </span>
                    <span className="rounded-full bg-black/50 px-3.5 py-1.5 text-[13px] font-semibold backdrop-blur-md">Watch together</span>
                  </span>
                  {otherHere && (
                    <span className="absolute bottom-3 left-3 flex items-center gap-2 rounded-full bg-black/50 py-1 pl-1 pr-3 text-[12px] backdrop-blur-md">
                      <span className="flex -space-x-2">
                        {here.slice(0, 3).map((p) => (
                          <Avatar key={p.id} user={p} size={22} className="rounded-full ring-2 ring-black/60" />
                        ))}
                      </span>
                      {hereLine}
                    </span>
                  )}
                </button>
              )}
            </div>

            {/* What's on */}
            <div className="mt-4 flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-[18px] font-semibold leading-snug tracking-[-0.015em]">{duet.title}</p>
                <p className="mt-1 flex items-center gap-1.5 text-[12.5px] text-white/55">
                  <KindIcon kind={duet.kind} className="h-3.5 w-3.5" />
                  {duet.kind === "youtube" ? "YouTube" : duet.kind === "movie" ? "deChat Movies" : duet.kind === "embed" ? "Web" : "Video"} · picked by {nameOf(duet.startedBy)} · {mine ? hereLine : `not ${verb} here`}
                </p>
              </div>
            </div>
            {mine && mediaError && (
              <div className="mt-3 flex items-center gap-3 rounded-2xl bg-red-500/10 px-3 py-2.5 text-[12.5px] text-red-200 ring-1 ring-red-400/20">
                <span className="flex-1">{mediaError}</span>
                {duet.queue.length > 0 && (
                  <button onClick={() => duetAction(id, { action: "next" }).catch(() => {})} className="h-8 rounded-full bg-white px-3 text-[12px] font-semibold text-black">
                    Skip
                  </button>
                )}
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {mine && away.length > 0 && people.length > 0 && (
                <Chip
                  Icon={BellRing}
                  disabled={called}
                  onClick={() => {
                    setCalled(true);
                    duetAction(id, { action: "call" })
                      .then(() => setNotice(`${ringWho} got a notification`))
                      .catch((e) => setNotice(e instanceof Error ? e.message : "Couldn't reach them"));
                    window.setTimeout(() => setCalled(false), 30_000);
                  }}
                >
                  {called ? `Called ${ringWho}` : `Call ${ringWho} in`}
                </Chip>
              )}
              {mine && canPip && !youtube && !embed && (
                <Chip Icon={PictureInPicture2} onClick={() => videoTools().pip()}>
                  Floating window
                </Chip>
              )}
              {mine && (
                <Chip Icon={LogOut} onClick={leave}>
                  Stop here
                </Chip>
              )}
              <Chip
                Icon={Power}
                danger
                onClick={() => {
                  if (mine) leave();
                  duetAction(id, { action: "stop" }).catch(() => {});
                }}
              >
                End for {all}
              </Chip>
            </div>

            {/* Up next */}
            <section id="duet-up-next" className="mt-8 scroll-mt-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold">Up next</h2>
                {duet.queue.length > 1 && (
                  <button
                    onClick={() =>
                      duetAction(id, { action: "shuffle" })
                        .then(() => setNotice("Shuffled"))
                        .catch(() => {})
                    }
                    className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium text-white/75 ring-1 ring-white/10 hover:bg-white/10"
                  >
                    <Shuffle className="h-3.5 w-3.5" /> Shuffle
                  </button>
                )}
              </div>
              {duet.queue.length === 0 ? (
                <p className="mt-2 text-[13px] text-white/45">Nothing yet. What you add plays after this one.</p>
              ) : (
                <UpNext
                  queue={duet.queue}
                  nameOf={nameOf}
                  onMove={(itemId, to) => duetAction(id, { action: "move", itemId, to }).catch(() => {})}
                  onRemove={(itemId) => duetAction(id, { action: "unqueue", itemId }).catch(() => {})}
                />
              )}
            </section>

            {/* Add */}
            <section className="mt-8">
              <h2 className="mb-3 text-[15px] font-semibold">Add to the Duet</h2>
              {addControls}
            </section>

            {/* Played before */}
            {library.length > 0 && (
              <section className="mt-8">
                <h2 className="text-[15px] font-semibold">{room ? "Played in this group" : "Played in this chat"}</h2>
                <ul className="mt-3 space-y-2">
                  {library.map((m) => {
                    const current = duet.fileId === m.fileId;
                    return (
                      <li key={m.fileId} className={`flex items-center gap-3 rounded-2xl p-2 pr-2.5 ${current ? "bg-white/[0.09] ring-1 ring-white/15" : ""}`}>
                        <Thumb kind={m.kind} fileId={m.fileId} title={m.title} className="aspect-video w-24 shrink-0 overflow-hidden rounded-xl" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] font-medium">{m.title}</span>
                          <span className="mt-0.5 flex items-center gap-1 text-[11.5px] text-white/45">
                            <KindIcon kind={m.kind} className="h-3 w-3" />
                            {current ? "Playing now" : `Added by ${nameOf(m.addedBy)}`}
                            {m.duration ? ` · ${clock(m.duration)}` : ""}
                          </span>
                        </span>
                        {!current && (
                          <button
                            onClick={() => {
                              unlock();
                              if (m.kind === "youtube" && !duets[id]) primeYoutube(m.fileId);
                              queue(m.fileId, m.kind)
                                .then(() => setNotice("Added to Up next"))
                                .catch((e) => setNotice(e instanceof Error ? e.message : "Couldn't add"));
                            }}
                            aria-label={`Add ${m.title} to Up next`}
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 transition hover:bg-white/20"
                          >
                            <ListPlus className="h-4 w-4" />
                          </button>
                        )}
                        {!current && (
                          <button
                            onClick={() =>
                              duetAction(id, { action: "forget", fileId: m.fileId })
                                .then(() => setNotice("Removed"))
                                .catch((e) => setNotice(e instanceof Error ? e.message : "Couldn't remove"))
                            }
                            aria-label={`Remove ${m.title}`}
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/45 transition hover:bg-white/10 hover:text-red-300"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
        </div>
      </div>
      {sheets}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

function Tile({ Icon, label, sub, onClick }: { Icon: LucideIcon; label: string; sub: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex flex-col items-start gap-2 rounded-2xl bg-white/[0.06] p-3 text-left ring-1 ring-white/10 transition hover:bg-white/[0.1] active:scale-[0.98]">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-white text-black">
        <Icon className="h-[18px] w-[18px]" />
      </span>
      <span>
        <span className="block text-[13.5px] font-semibold text-white">{label}</span>
        <span className="block text-[11px] text-white/45">{sub}</span>
      </span>
    </button>
  );
}

function Chip({ Icon, children, onClick, danger, disabled }: { Icon: LucideIcon; children: React.ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold ring-1 transition active:scale-95 disabled:opacity-50 ${
        danger ? "bg-red-500/15 text-red-200 ring-red-400/25 hover:bg-red-500/25" : "bg-white/[0.08] text-white ring-white/10 hover:bg-white/[0.14]"
      }`}
    >
      <Icon className="h-3.5 w-3.5" /> {children}
    </button>
  );
}

function KindIcon({ kind, className }: { kind: string; className?: string }) {
  const I = kind === "audio" ? Music : kind === "youtube" || kind === "embed" ? MonitorPlay : kind === "movie" ? Clapperboard : Film;
  return <I className={className} />;
}

/** A still for a video: YouTube's thumbnail, or a frame a few seconds into the file. */
function Thumb({ kind, fileId, title = "", className = "", still }: { kind: string; fileId: string; title?: string; className?: string; still?: boolean }) {
  if (kind === "youtube")
    // eslint-disable-next-line @next/next/no-img-element -- YouTube's own thumbnail
    return <img src={`https://i.ytimg.com/vi/${fileId}/hqdefault.jpg`} alt="" className={`object-cover ${className}`} />;
  if (kind === "embed")
    return (
      <span className={`grid place-items-center bg-[#141416] ${className}`}>
        <MonitorPlay className="h-6 w-6 text-white/55" />
      </span>
    );
  if (kind === "audio") return <SongThumb fileId={fileId} title={title} className={className} />;
  const src = kind === "movie" ? `/api/movies/stream/${fileId}` : `/api/files/${fileId}`;
  return (
    <span className={`relative block bg-[#141416] ${className}`}>
      <video src={`${src}#t=${still ? 8 : 4}`} preload="metadata" muted playsInline className="absolute inset-0 h-full w-full object-cover" />
    </span>
  );
}

/** A song's album cover (from the file, or found online), or the default. */
function SongThumb({ fileId, title, className = "" }: { fileId: string; title: string; className?: string }) {
  const meta = useSongMeta(fileId, "audio", title);
  return meta.cover ? (
    // eslint-disable-next-line @next/next/no-img-element -- album art
    <img src={meta.cover} alt="" className={`object-cover ${className}`} />
  ) : (
    <span className={`grid place-items-center bg-gradient-to-br from-[#2a2a30] to-[#141416] ${className}`}>
      <Music className="h-5 w-5 text-white/60" />
    </span>
  );
}

/** Up next with drag-to-reorder: hold the grip and move up or down. */
function UpNext({
  queue,
  nameOf,
  onMove,
  onRemove,
}: {
  queue: QueuedSong[];
  nameOf: (userId: string) => string;
  onMove: (itemId: string, to: number) => void;
  onRemove: (itemId: string) => void;
}) {
  const [drag, setDrag] = useState<{ id: string; from: number; startY: number; dy: number; step: number } | null>(null);
  const target = drag ? Math.max(0, Math.min(queue.length - 1, drag.from + Math.round(drag.dy / drag.step))) : -1;

  const end = () => {
    if (drag && target !== drag.from) onMove(drag.id, target);
    setDrag(null);
  };

  return (
    <ol className="mt-3 space-y-2">
      {queue.map((q, i) => {
        const dragging = drag?.id === q.id;
        let shift = 0;
        if (drag && !dragging) {
          if (drag.from < target && i > drag.from && i <= target) shift = -drag.step;
          if (drag.from > target && i < drag.from && i >= target) shift = drag.step;
        }
        return (
          <li
            key={q.id}
            style={{ transform: `translateY(${dragging ? drag.dy : shift}px)` }}
            className={`relative flex items-center gap-2.5 rounded-2xl bg-white/[0.05] p-2 pl-1 ring-1 ring-white/10 ${
              dragging ? "z-10 bg-[#26262b] shadow-xl shadow-black/50 ring-white/25" : drag ? "transition-transform duration-150" : ""
            }`}
          >
            <button
              aria-label={`Reorder ${q.title}`}
              className="grid h-10 w-7 shrink-0 cursor-grab touch-none place-items-center text-white/35 active:cursor-grabbing"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                const row = e.currentTarget.parentElement!;
                setDrag({ id: q.id, from: i, startY: e.clientY, dy: 0, step: row.offsetHeight + 8 });
              }}
              onPointerMove={(e) => drag && dragging && setDrag({ ...drag, dy: e.clientY - drag.startY })}
              onPointerUp={end}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(e) => {
                if (e.key === "ArrowUp" && i > 0) onMove(q.id, i - 1);
                if (e.key === "ArrowDown" && i < queue.length - 1) onMove(q.id, i + 1);
              }}
            >
              <GripVertical className="h-4 w-4" />
            </button>
            <Thumb kind={q.kind} fileId={q.fileId} title={q.title} className="aspect-video w-20 shrink-0 overflow-hidden rounded-lg" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium">{q.title}</span>
              <span className="mt-0.5 flex items-center gap-1 text-[11px] text-white/50">
                <KindIcon kind={q.kind} className="h-3 w-3" />
                Added by {nameOf(q.addedBy)}
                {q.duration ? ` · ${clock(q.duration)}` : ""}
              </span>
            </span>
            <button onClick={() => onRemove(q.id)} aria-label={`Remove ${q.title}`} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/55 transition hover:bg-white/10">
              <X className="h-4 w-4" />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
