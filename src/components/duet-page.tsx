"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Avatar } from "./avatar";
import { measure, uploadFile, useChat, useDuetPeople } from "./chat-store";
import { DuetReactions, DuetScreen, primeYoutube, useDuet, useDuetClock, videoTools, warmYoutube } from "./duet";
import { youtubeId } from "@/lib/youtube";
import { useDuetPlayer } from "./stores";
import { RoomSheet } from "./room-sheets";
import { DuetTheater } from "./duet-theater";
import { MyFilesSheet } from "./my-files";
import {
  ArrowLeft,
  Back10Icon,
  CloseIcon,
  ExpandIcon,
  GripIcon,
  HeadphonesIcon,
  PauseFilledIcon,
  PipIcon,
  PlayFilledIcon,
  PlusIcon,
  ShuffleIcon,
  SkipNextIcon,
  TrashIcon,
  TvIcon,
} from "./icons";
import { clock } from "@/lib/format";
import { DUET_REACTIONS, LIMITS, type QueuedSong } from "@/lib/types";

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
  const closeTheater = useCallback(() => setTheater(false), []);
  const duet = duets[id];
  const library = duetLibrary[id] ?? [];
  const mine = joined === id;
  const playing = mine && !!duet?.playing && !needsTap;
  const video = !!duet && duet.kind !== "audio";
  const youtube = duet?.kind === "youtube";
  const mediaError = useDuetPlayer((s) => s.error);
  const [link, setLink] = useState("");
  const [linking, setLinking] = useState(false);

  const [scrub, setScrub] = useState<number | null>(null);
  const scrubRef = useRef<number | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [notice, setNotice] = useState("");
  const [called, setCalled] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const canPip = useSyncExternalStore(noop, pipSupported, () => false);

  useEffect(() => {
    loadDuet(id).catch(() => {});
  }, [id, loadDuet]);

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
  const shown = mine ? (scrub ?? time) : 0;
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
    await duetAction(id, kind === "youtube" ? { action: "queue", youtube: fileId } : { action: "queue", fileId });
    if (wasIdle || !joined) join(id);
  };

  /** Paste a YouTube link: it plays now if nothing is on, otherwise joins Up next. */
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
      await queue(value, "youtube");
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

  const commit = () => {
    const to = scrubRef.current;
    if (to == null) return;
    scrubRef.current = null;
    seek(id, to);
    setScrub(null);
  };

  const react = (emoji: string) => duetAction(id, { action: "react", emoji }).catch(() => {});

  return (
    <div className="flex h-full flex-col bg-black text-white">
      <div className="gradient-chat relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-b-[30px] lg:mx-3 lg:my-3 lg:rounded-[28px]">
        <header className="flex shrink-0 items-center gap-3 px-4 pb-2 pt-[max(env(safe-area-inset-top),16px)] lg:px-6 lg:pt-5">
          <Link
            href={`/c/${id}`}
            aria-label="Back to chat"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#4a4d57]/70 ring-1 ring-white/15 backdrop-blur-md"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-1.5 text-[20px] font-semibold tracking-[-0.03em]">
              {video ? <TvIcon className="h-5 w-5" /> : <HeadphonesIcon className="h-5 w-5" />}{" "}
              <span className="truncate">{room ? room.name : "Duet"}</span>
            </h1>
            <p className="truncate text-[11.5px] text-white/70">
              {room ? `${room.members.length} people · ${here.length + (mine ? 1 : 0)} ${verb}` : label ? `with ${label}` : " "}
            </p>
          </div>
          {people.length > 0 && (
            <button
              onClick={() => room && setRoomSheet(true)}
              disabled={!room}
              aria-label={room ? "People in this room" : undefined}
              className="flex shrink-0 -space-x-2"
              title={otherHere ? hereLine : undefined}
            >
              <Avatar user={me} size={28} className={`rounded-full ring-2 ring-black/30 ${mine ? "" : "opacity-40"}`} />
              {[...here, ...away].slice(0, room ? 3 : 1).map((p) => (
                <Avatar key={p.id} user={p} size={28} className={`rounded-full ring-2 ring-black/30 ${here.includes(p) ? "" : "opacity-40"}`} />
              ))}
              {room && people.length > 3 && (
                <span className="grid h-7 w-7 place-items-center rounded-full bg-white/20 text-[10.5px] font-semibold ring-2 ring-black/30">
                  +{people.length - 3}
                </span>
              )}
            </button>
          )}
        </header>

        {notice && (
          <div className="absolute left-1/2 top-20 z-30 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-xs backdrop-blur animate-[pop-in_150ms_ease-out]">
            {notice}
          </div>
        )}

        {duet && <DuetReactions conversationId={id} rise={-420} />}

        <div className="no-scrollbar flex-1 overflow-y-auto overscroll-contain px-4 pb-8 lg:px-6">
          <div className={`mx-auto ${video ? "max-w-2xl" : "max-w-md"}`}>
            {/* Now playing */}
            <section className={`mt-2 rounded-[26px] bg-black/30 ring-1 ring-white/10 backdrop-blur-md ${video ? "p-3 sm:p-4" : "p-5"}`}>
              {video && mine && theater ? (
                <div className="grid aspect-video w-full place-items-center rounded-[18px] bg-black/60 text-[13px] text-white/60">Playing full screen</div>
              ) : video && mine ? (
                <div className="relative">
                  <DuetScreen youtube={youtube} className="aspect-video w-full rounded-[18px]" />
                  {needsTap && duet.playing && !youtube && (
                    <button
                      onClick={() => toggle(id)}
                      aria-label="Catch up"
                      className="absolute inset-0 grid place-items-center rounded-[18px] bg-black/40"
                    >
                      <span className="grid h-16 w-16 place-items-center rounded-full bg-white text-black">
                        <PlayFilledIcon className="ml-1 h-7 w-7" />
                      </span>
                    </button>
                  )}
                </div>
              ) : video ? (
                <div className="grid aspect-video w-full place-items-center rounded-[18px] bg-gradient-to-br from-white/20 to-white/[0.04] ring-1 ring-white/15">
                  <TvIcon className="h-14 w-14 text-white/80" />
                </div>
              ) : (
                <div className="mx-auto grid aspect-square w-full max-w-[220px] place-items-center rounded-[22px] bg-gradient-to-br from-white/25 to-white/[0.04] ring-1 ring-white/15">
                  <HeadphonesIcon className={`h-16 w-16 text-white/85 ${playing ? "animate-pulse" : ""}`} />
                </div>
              )}

              {duet ? (
                <div className={video ? "px-2 pb-2" : ""}>
                  <p className={`mt-4 line-clamp-2 font-semibold leading-snug tracking-[-0.02em] ${video ? "text-[16px]" : "text-center text-[18px]"}`}>
                    {duet.title}
                  </p>
                  <p className={`mt-1 text-[12px] text-white/55 ${video ? "" : "text-center"}`}>
                    Picked by {nameOf(duet.startedBy)} ·{" "}
                    {mine ? hereLine : `Not ${verb} on this device`}
                  </p>
                  {mine && away.length > 0 && people.length > 0 && (
                    <div className={`mt-2.5 flex ${video ? "" : "justify-center"}`}>
                      <button
                        onClick={() => {
                          setCalled(true);
                          duetAction(id, { action: "call" })
                            .then(() => setNotice(`${ringWho} got a notification`))
                            .catch((e) => setNotice(e instanceof Error ? e.message : "Couldn't reach them"));
                          window.setTimeout(() => setCalled(false), 30_000);
                        }}
                        disabled={called}
                        className="flex h-8 items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-[12.5px] font-semibold ring-1 ring-white/20 transition hover:bg-white/25 active:scale-95 disabled:opacity-50"
                      >
                        🔔 {called ? `Called ${ringWho}` : `Call ${ringWho} in`}
                      </button>
                    </div>
                  )}

                  <div className="mt-4 flex items-center gap-2 text-[10.5px] tabular-nums text-white/55">
                    <span className="w-10 text-right">{clock(shown)}</span>
                    <input
                      type="range"
                      min={0}
                      max={len || 1}
                      step={1}
                      value={Math.min(shown, len || 1)}
                      disabled={!mine || !len}
                      onChange={(e) => {
                        scrubRef.current = Number(e.target.value);
                        setScrub(scrubRef.current);
                      }}
                      onPointerUp={commit}
                      onTouchEnd={commit}
                      onKeyUp={commit}
                      onBlur={commit}
                      aria-label={`Seek for ${all}`}
                      className="h-5 min-w-0 flex-1 cursor-pointer accent-white disabled:opacity-40"
                    />
                    <span className="w-10">{len ? clock(len) : "–:––"}</span>
                  </div>

                  {mine ? (
                    <div className="relative mt-3 flex items-center justify-center gap-6">
                      <button
                        onClick={() => seek(id, Math.max(0, time - 10))}
                        aria-label="Back 10 seconds"
                        className="grid h-11 w-11 place-items-center rounded-full text-white/85 transition active:scale-90"
                      >
                        <Back10Icon className="h-6 w-6" />
                      </button>
                      <button
                        onClick={() => toggle(id)}
                        aria-label={playing ? `Pause for ${all}` : `Play for ${all}`}
                        className="grid h-16 w-16 place-items-center rounded-full bg-white text-black transition active:scale-95"
                      >
                        {playing ? <PauseFilledIcon className="h-7 w-7" /> : <PlayFilledIcon className="ml-1 h-7 w-7" />}
                      </button>
                      <button
                        onClick={() => duetAction(id, { action: "next" }).catch(() => setNotice("Nothing up next. Add something."))}
                        aria-label="Next"
                        disabled={!duet.queue.length}
                        className="grid h-11 w-11 place-items-center rounded-full text-white/85 transition active:scale-90 disabled:opacity-30"
                      >
                        <SkipNextIcon className="h-6 w-6" />
                      </button>
                      {video && (
                        <div className="absolute right-0 flex gap-1">
                          {canPip && !youtube && (
                            <button
                              onClick={() => videoTools().pip()}
                              aria-label="Picture in picture"
                              className="grid h-9 w-9 place-items-center rounded-full text-white/75 transition hover:bg-white/10"
                            >
                              <PipIcon className="h-[18px] w-[18px]" />
                            </button>
                          )}
                          <button
                            onClick={() => setTheater(true)}
                            aria-label="Full screen"
                            className="grid h-9 w-9 place-items-center rounded-full text-white/75 transition hover:bg-white/10"
                          >
                            <ExpandIcon className="h-[18px] w-[18px]" />
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      onClick={() => join(id)}
                      className="mx-auto mt-4 flex h-12 items-center gap-2 rounded-full bg-white px-7 text-[15px] font-semibold text-black transition active:scale-95"
                    >
                      {video ? <TvIcon className="h-5 w-5" /> : <HeadphonesIcon className="h-5 w-5" />} {video ? "Watch" : "Listen"}
                    </button>
                  )}
                  {mine && mediaError && (
                    <div className="mt-3 flex items-center justify-center gap-3 text-[12.5px] text-red-200">
                      <span>{mediaError}</span>
                      {duet.queue.length > 0 && (
                        <button
                          onClick={() => duetAction(id, { action: "next" }).catch(() => {})}
                          className="h-7 rounded-full bg-white px-3 text-[12px] font-semibold text-black"
                        >
                          Skip
                        </button>
                      )}
                    </div>
                  )}
                  {mine && needsTap && duet.playing && !mediaError && (
                    <p className="mt-3 text-center text-[12px] text-white/60">
                      {youtube ? "Tap the video to start it on this device." : "Paused on this device. Tap ▶ to catch up."}
                    </p>
                  )}

                  {/* Reactions */}
                  <div className="mt-4 flex justify-center gap-1">
                    {DUET_REACTIONS.map((e) => (
                      <button
                        key={e}
                        onClick={() => react(e)}
                        aria-label={`React ${e}`}
                        className="grid h-10 w-10 place-items-center rounded-full text-[22px] transition hover:bg-white/10 active:scale-125"
                      >
                        {e}
                      </button>
                    ))}
                  </div>

                  {/* Stop */}
                  <div className="mt-3 flex justify-center gap-2">
                    {mine && (
                      <button
                        onClick={leave}
                        className="flex h-9 items-center gap-1.5 rounded-full bg-white/15 px-4 text-[12.5px] font-semibold ring-1 ring-white/20 transition hover:bg-white/25 active:scale-95"
                      >
                        <CloseIcon className="h-3 w-3" /> Stop on this device
                      </button>
                    )}
                    <button
                      onClick={() => {
                        if (mine) leave();
                        duetAction(id, { action: "stop" }).catch(() => {});
                      }}
                      className="flex h-9 items-center rounded-full bg-red-500/20 px-4 text-[12.5px] font-semibold text-red-200 ring-1 ring-red-300/30 transition hover:bg-red-500/30 active:scale-95"
                    >
                      End for {all}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-5 text-center">
                  <p className="text-[17px] font-semibold">Nothing playing</p>
                  <p className="mt-1 text-[13px] text-white/55">
                    Add songs or videos. You and {first || "your friend"} hear and see them in sync{room ? "" : " while you chat"}.
                  </p>
                </div>
              )}
            </section>

            {/* Add songs / videos */}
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
            <button
              onClick={() => {
                unlock(); // this tap lets the first one start on its own after uploading
                picker.current?.click();
              }}
              className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white text-[14px] font-semibold text-black transition active:scale-[0.99]"
            >
              <PlusIcon className="h-4 w-4" /> {duet ? "Add songs or videos" : "Choose songs or videos"}
            </button>
            <button
              onClick={() => {
                unlock(); // this tap lets a picked song start with sound
                setReusing(true);
              }}
              className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-white/10 text-[13.5px] font-semibold ring-1 ring-white/15 transition hover:bg-white/15 active:scale-[0.99]"
            >
              🗂️ From my files
            </button>
            <p className="mt-1.5 text-center text-[11px] text-white/40">Songs, or MP4/MOV videos up to 2 GB. Already shared? Reuse it, no upload.</p>

            {/* YouTube */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void addLink();
              }}
              className="mt-3 flex h-12 items-center gap-2 rounded-2xl bg-black/30 pl-3.5 pr-1.5 ring-1 ring-white/15 focus-within:ring-white/35"
            >
              <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[#ff0033] text-white">
                <PlayFilledIcon className="ml-px h-3 w-3" />
              </span>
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
                placeholder="Paste a YouTube link"
                aria-label="YouTube link"
                className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-white/40"
              />
              <button
                type="submit"
                disabled={!link.trim() || linking}
                className="h-9 shrink-0 rounded-xl bg-white px-4 text-[13px] font-semibold text-black transition active:scale-95 disabled:opacity-40"
              >
                {linking ? "Adding…" : duet ? "Add" : "Play"}
              </button>
            </form>

            {uploads.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {uploads.map((u) => (
                  <li key={u.key} className="relative overflow-hidden rounded-xl bg-black/30 px-3 py-2.5 ring-1 ring-white/10">
                    {!u.error && (
                      <span className="absolute inset-y-0 left-0 bg-white/10 transition-[width]" style={{ width: `${Math.round(u.progress * 100)}%` }} />
                    )}
                    <span className="relative flex items-center gap-2 text-[12.5px]">
                      <span className="min-w-0 flex-1 truncate">{u.name}</span>
                      {u.error ? (
                        <>
                          <span className="text-right text-red-300">{u.error}</span>
                          <button
                            onClick={() => setUploads((all) => all.filter((x) => x.key !== u.key))}
                            aria-label="Dismiss"
                            className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-white/60"
                          >
                            <CloseIcon className="h-3 w-3" />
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

            {/* Up next */}
            {duet && (
              <section className="mt-6">
                <div className="flex items-center justify-between">
                  <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-white/55">Up next</h2>
                  {duet.queue.length > 1 && (
                    <button
                      onClick={() =>
                        duetAction(id, { action: "shuffle" })
                          .then(() => setNotice("Shuffled"))
                          .catch(() => {})
                      }
                      className="flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium text-white/75 transition hover:bg-white/10"
                    >
                      <ShuffleIcon className="h-3.5 w-3.5" /> Shuffle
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
            )}

            {/* Played before */}
            {library.length > 0 && (
              <section className="mt-6">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-white/55">{room ? "Played in this group" : "Played in this chat"}</h2>
                <ul className="mt-2 space-y-1">
                  {library.map((m) => {
                    const current = duet?.fileId === m.fileId;
                    const Icon = m.kind === "audio" ? HeadphonesIcon : TvIcon;
                    return (
                      <li key={m.fileId} className="flex items-center gap-3 rounded-xl px-3 py-2">
                        <Icon className="h-4 w-4 shrink-0 text-white/45" />
                        <span className="min-w-0 flex-1">
                          <span className={`block truncate text-[13px] ${current ? "font-semibold" : ""}`}>{m.title}</span>
                          <span className="block text-[11px] text-white/45">
                            {current ? "Playing now" : `${m.kind === "youtube" ? "YouTube · " : ""}Added by ${nameOf(m.addedBy)}`}
                            {m.duration ? ` · ${clock(m.duration)}` : ""}
                          </span>
                        </span>
                        {!current && (
                          <button
                            onClick={() => {
                              unlock();
                              if (m.kind === "youtube" && !duets[id]) primeYoutube(m.fileId);
                              queue(m.fileId, m.kind)
                                .then(() => duet && setNotice("Added to Up next"))
                                .catch((e) => setNotice(e instanceof Error ? e.message : "Couldn't add"));
                            }}
                            aria-label={duet ? `Add ${m.title} to Up next` : `Play ${m.title}`}
                            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 transition hover:bg-white/20"
                          >
                            {duet ? <PlusIcon className="h-4 w-4" /> : <PlayFilledIcon className="ml-0.5 h-3.5 w-3.5" />}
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
                            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/50 transition hover:bg-white/10 hover:text-red-300"
                          >
                            <TrashIcon className="h-4 w-4" />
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
      {roomSheet && room && <RoomSheet room={room} onClose={() => setRoomSheet(false)} />}
      {theater && mine && video && <DuetTheater id={id} onClose={closeTheater} />}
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
    </div>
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
    <ol className="mt-2 space-y-1.5">
      {queue.map((q, i) => {
        const dragging = drag?.id === q.id;
        let shift = 0;
        if (drag && !dragging) {
          if (drag.from < target && i > drag.from && i <= target) shift = -drag.step;
          if (drag.from > target && i < drag.from && i >= target) shift = drag.step;
        }
        const Icon = q.kind === "audio" ? HeadphonesIcon : TvIcon;
        return (
          <li
            key={q.id}
            style={{ transform: `translateY(${dragging ? drag.dy : shift}px)` }}
            className={`relative flex items-center gap-2 rounded-xl bg-black/25 py-2 pl-1 pr-2 ring-1 ring-white/10 ${
              dragging ? "z-10 bg-[#2a2b31] shadow-xl shadow-black/40 ring-white/25" : drag ? "transition-transform duration-150" : ""
            }`}
          >
            <button
              aria-label={`Reorder ${q.title}`}
              className="grid h-9 w-8 shrink-0 cursor-grab touch-none place-items-center text-white/40 active:cursor-grabbing"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                const row = e.currentTarget.parentElement!;
                setDrag({ id: q.id, from: i, startY: e.clientY, dy: 0, step: row.offsetHeight + 6 });
              }}
              onPointerMove={(e) => drag && dragging && setDrag({ ...drag, dy: e.clientY - drag.startY })}
              onPointerUp={end}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(e) => {
                if (e.key === "ArrowUp" && i > 0) onMove(q.id, i - 1);
                if (e.key === "ArrowDown" && i < queue.length - 1) onMove(q.id, i + 1);
              }}
            >
              <GripIcon className="h-4 w-4" />
            </button>
            <Icon className="h-4 w-4 shrink-0 text-white/45" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium">{q.title}</span>
              <span className="block text-[11px] text-white/50">
                {q.kind === "youtube" ? "YouTube · " : ""}Added by {nameOf(q.addedBy)}
                {q.duration ? ` · ${clock(q.duration)}` : ""}
              </span>
            </span>
            <button
              onClick={() => onRemove(q.id)}
              aria-label={`Remove ${q.title}`}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/60 transition hover:bg-white/10"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
