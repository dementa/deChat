"use client";

import { ArrowLeft as ArrowLeftIcon, ArrowRight as ArrowRightIcon, ArrowUp as ArrowUpIcon, BellRing, Flag, Skull, Trophy } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Avatar } from "./avatar";
import { api, onServerEvent, useChat, useChatStore } from "./chat-store";
import { ArrowLeft, CloseIcon } from "./icons";
import { useHome } from "./stores";
import { HEIGHT, LEVELS, PALETTE, RaceWorld, WIDTH, type Ghost, type Input } from "@/lib/race-engine";
import type { Race } from "@/lib/types";

const STEP = 1 / 120;
const POS_EVERY_MS = 70;

type Phase = "practice" | "countdown" | "racing" | "done";

const post = (id: string, body: object, keepalive = false) =>
  api<{ race: Race | null; serverNow: number }>(`/api/conversations/${id}/race`, {
    method: "POST",
    body: JSON.stringify(body),
    keepalive,
  });

/** "🦋 Retisha Nakiyemba" → "Retisha": the first word with a letter in it. */
export const firstName = (name: string) =>
  name.split(/\s+/).find((w) => /[\p{L}\p{N}]/u.test(w)) ?? name.split(/\s+/)[0] ?? name;

const coarse = () => typeof window !== "undefined" && matchMedia("(pointer: coarse)").matches;
const noop = () => () => {};

export function RacePage({ id }: { id: string }) {
  const { me, conversations } = useChat();
  const other = conversations.find((c) => c.id === id)?.other;
  const first = other ? firstName(other.name) : "them";
  const [race, setRace] = useState<Race | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [deaths, setDeaths] = useState(0);
  const [practiceWin, setPracticeWin] = useState(false);
  const touch = useSyncExternalStore(noop, coarse, () => false);

  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<RaceWorld | null>(null);
  const input = useRef<Input>({ left: false, right: false, jump: false });
  const ghost = useRef<(Ghost & { tx: number; ty: number }) | null>(null);
  const raceRef = useRef<Race | null>(null);
  const finished = useRef(false);
  const serverNow = useCallback(() => useChatStore.getState().serverNow(), []);

  const myReady = !!race?.ready.includes(me.id);
  const theirReady = !!other && !!race?.ready.includes(other.id);
  const theyreHere = !!other && !!race?.present.includes(other.id);
  const startAt = race?.startAt ?? 0;
  const phase: Phase =
    race?.state === "running" ? (now < startAt ? "countdown" : "racing") : race?.state === "done" ? "done" : "practice";
  const phaseRef = useRef(phase);
  const firstRef = useRef(first);
  const togetherRef = useRef(false);
  useLayoutEffect(() => {
    raceRef.current = race;
    phaseRef.current = phase;
    firstRef.current = first;
    // Both of us on this screen: we see each other, even while practising.
    togetherRef.current = theyreHere && !!race?.present.includes(me.id);
  });
  const level = LEVELS[(race?.level ?? 0) % LEVELS.length];

  // Load the match, follow it live, and leave it when this screen closes.
  useEffect(() => {
    let alive = true;
    api<{ race: Race | null; serverNow: number }>(`/api/conversations/${id}/race`)
      .then((r) => {
        if (!alive) return;
        setRace(r.race);
        // Tell the other racer I'm here (a round only starts with both on this screen).
        if (r.race) post(id, { action: "here" }).then((h) => alive && setRace(h.race)).catch(() => {});
      })
      .catch(() => {})
      .finally(() => alive && setLoaded(true));
    const off = onServerEvent((e) => {
      if (e.type === "race" && e.conversationId === id) setRace(e.race);
      if (e.type === "racePos" && e.conversationId === id) {
        const [x, y, f, d] = e.p;
        const g = ghost.current;
        ghost.current = {
          x: g && !g.dead ? g.x : x,
          y: g && !g.dead ? g.y : y,
          tx: x,
          ty: y,
          facing: f < 0 ? -1 : 1,
          dead: d === 1,
          name: "",
        };
      }
    });
    const leave = () => {
      if (raceRef.current) post(id, { action: "leave" }, true).catch(() => {});
    };
    window.addEventListener("pagehide", leave);
    return () => {
      alive = false;
      off();
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [id]);

  // Came from the Games tab: send the challenge (or accept theirs) straight away.
  const router = useRouter();
  const wantsChallenge = useSearchParams().get("challenge") === "1";
  useEffect(() => {
    if (!wantsChallenge || !loaded) return;
    router.replace(`/c/${id}/race`);
    if (!other || myReady || race?.state === "running") return;
    post(id, { action: "ready" })
      .then((r) => setRace(r.race))
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't send the challenge"));
  }, [wantsChallenge, loaded, other, myReady, race?.state, id, router]);

  // A match appeared (or a new round) while I'm already on this screen: I'm here.
  const meHere = !!race?.present.includes(me.id);
  const hasRace = !!race;
  useEffect(() => {
    if (!loaded || !hasRace || meHere) return;
    post(id, { action: "here" })
      .then((r) => setRace(r.race))
      .catch(() => {});
  }, [loaded, hasRace, meHere, id]);

  // A clock for the countdown and the race timer.
  useEffect(() => {
    if (phase !== "countdown" && phase !== "racing") return;
    const t = window.setInterval(() => setNow(serverNow()), 100);
    return () => window.clearInterval(t);
  }, [phase, serverNow]);

  // A fresh level for each round (and for practice).
  const levelIndex = race?.level ?? 0;
  const key = `${levelIndex}:${race?.state === "running" ? `race${race.round}` : "practice"}`;
  const fresh = useMemo(() => ({ key, world: new RaceWorld(levelIndex) }), [key, levelIndex]);
  useLayoutEffect(() => {
    world.current = fresh.world;
    finished.current = false;
    ghost.current = null;
  }, [fresh]);

  // Keyboard.
  useEffect(() => {
    const set = (e: KeyboardEvent, down: boolean) => {
      const k = e.key.toLowerCase();
      if (k === "arrowleft" || k === "a") input.current.left = down;
      else if (k === "arrowright" || k === "d") input.current.right = down;
      else if (k === "arrowup" || k === "w" || k === " ") input.current.jump = down;
      else return;
      e.preventDefault();
    };
    const down = (e: KeyboardEvent) => set(e, true);
    const up = (e: KeyboardEvent) => set(e, false);
    const blur = () => (input.current = { left: false, right: false, jump: false });
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // The game loop: fixed physics steps, draw every frame, send my runner to the other racer.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext("2d")!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    el.width = WIDTH * dpr;
    el.height = HEIGHT * dpr;
    const colors = PALETTE;

    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let lastSent = 0;
    let lastDeaths = -1;
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const w = world.current;
      if (!w) return;
      acc = Math.min(0.25, acc + (t - last) / 1000);
      last = t;
      const ph = phaseRef.current;
      const frozen = ph === "countdown" || ph === "done";
      while (acc >= STEP) {
        acc -= STEP;
        if (w.step(STEP, input.current, frozen) === "win") {
          if (ph === "racing" && !finished.current) {
            finished.current = true;
            post(id, { action: "finish" })
              .then((r) => setRace(r.race))
              .catch(() => {});
          } else if (ph === "practice") {
            setPracticeWin(true);
            window.setTimeout(() => {
              w.respawn();
              setPracticeWin(false);
            }, 1200);
          }
        }
      }
      if (w.deaths !== lastDeaths) {
        lastDeaths = w.deaths;
        setDeaths(w.deaths);
      }

      // Ease the ghost toward where they last said they were.
      const g = ghost.current;
      if (g) {
        g.x += (g.tx - g.x) * 0.35;
        g.y += (g.ty - g.y) * 0.35;
      }
      const together = togetherRef.current;
      if (!together && ph === "practice") ghost.current = null;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      w.draw(ctx, colors, ghost.current ? { ...ghost.current, name: firstRef.current } : null);

      if ((ph === "racing" || (ph === "practice" && together)) && t - lastSent > POS_EVERY_MS) {
        lastSent = t;
        post(id, { action: "pos", p: [Math.round(w.x), Math.round(w.y), w.facing, w.dead ? 1 : 0] }).catch(() => {});
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [id]);

  const act = (body: object) => {
    setError("");
    post(id, body)
      .then((r) => setRace(r.race))
      .catch((e) => setError(e instanceof Error ? e.message : "Something went wrong"));
  };

  const count = Math.max(1, Math.ceil((startAt - now) / 1000));
  const elapsed = phase === "racing" ? Math.max(0, now - startAt) : 0;
  const iWon = race?.winner === me.id;
  const score = race && other ? `${race.wins[me.id] ?? 0} – ${race.wins[other.id] ?? 0}` : null;

  // What to say (and offer) before a round starts.
  const lobby = !loaded
    ? null
    : !race || (!myReady && !theirReady)
      ? { text: level.hint, button: { label: `Race ${first}`, run: () => act({ action: "ready" }), primary: true } }
      : myReady && theirReady && !theyreHere
        ? { text: `${first} accepted! Waiting for them to open the game…`, button: { label: `Call ${first}`, bell: true, run: () => act({ action: "invite" }) } }
        : myReady && !theirReady
          ? { text: `Waiting for ${first}… practice meanwhile`, button: { label: "Nudge", bell: true, run: () => act({ action: "invite" }) } }
          : { text: `${first} challenged you!`, button: { label: "I'm ready", run: () => act({ action: "ready" }), primary: true }, hot: true };

  const hudButton =
    "grid h-10 w-10 place-items-center rounded-[12px] bg-black/45 text-white ring-1 ring-white/15 backdrop-blur-sm transition active:scale-90";

  return (
    <div
      className={
        touch
          ? "keep-dark fixed inset-0 z-[70] select-none overflow-hidden bg-[#9a6a05] text-white"
          : "flex h-full flex-col bg-black p-0 text-white lg:p-3"
      }
    >
      <div className={`relative flex-1 overflow-hidden bg-[#9a6a05] ${touch ? "h-full" : "rounded-b-[30px] lg:rounded-[28px]"}`}>
        {/* The level, as big as the screen allows */}
        <div className="absolute inset-0 grid place-items-center" style={{ containerType: "size" }}>
          <div className="relative" style={{ aspectRatio: `${WIDTH} / ${HEIGHT}`, width: `min(100cqw, calc(100cqh * ${WIDTH / HEIGHT}))` }}>
            <canvas ref={canvas} className="block h-full w-full touch-none" aria-label={`Trap Race level: ${level.name}`} />

            {phase === "countdown" && (
              <div className="absolute inset-0 grid place-items-center bg-black/35">
                <span key={count} className="text-[72px] font-bold animate-[pop-in_250ms_ease-out]">
                  {count}
                </span>
              </div>
            )}
            {phase === "practice" && practiceWin && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center">
                <span className="rounded-full bg-black/60 px-4 py-2 text-[14px] font-semibold">Made it! Now race {first}</span>
              </div>
            )}
            {phase === "done" && race && (
              <div className="absolute inset-0 grid place-items-center bg-black/60 p-4 text-center animate-[fade-in_200ms_ease-out]">
                <div>
                  <p className="text-[34px] font-bold tracking-[-0.03em]">{iWon ? <>You win! <Trophy className="inline h-8 w-8 -translate-y-1 text-[#ffc83d]" /></> : `${first} wins`}</p>
                  <p className="mt-1 text-[13px] text-white/70">
                    {race.time != null ? `${iWon ? "You" : first} reached the door in ${(race.time / 1000).toFixed(1)}s` : `${iWon ? first : "You"} left the race`}
                  </p>
                  <div className="mt-4 flex justify-center gap-2">
                    <button
                      onClick={() => act({ action: "next" })}
                      className="h-10 rounded-full bg-white px-5 text-[14px] font-semibold text-black transition active:scale-95"
                    >
                      Next level
                    </button>
                    <Link href={`/c/${id}`} className="grid h-10 place-items-center rounded-full bg-white/15 px-5 text-[14px] font-semibold ring-1 ring-white/20">
                      Back to chat
                    </Link>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* HUD: exit + restart, level progress, score */}
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 px-[max(env(safe-area-inset-left),12px)] pt-[max(env(safe-area-inset-top),10px)] pr-[max(env(safe-area-inset-right),12px)]">
          <div className="pointer-events-auto flex gap-2">
            <Link href={`/c/${id}`} aria-label="Leave the game" className={hudButton}>
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <button
              onClick={() => world.current?.respawn()}
              disabled={phase === "countdown" || phase === "done"}
              aria-label="Restart from the beginning"
              className={`${hudButton} disabled:opacity-40`}
            >
              <RestartIcon className="h-5 w-5" />
            </button>
          </div>
          <div className="flex flex-col items-center gap-1.5">
            <div className="flex gap-1.5" aria-label={`Level ${levelIndex + 1} of ${LEVELS.length}`}>
              {LEVELS.map((l, i) => (
                <span
                  key={l.name}
                  className={`h-3.5 w-3.5 rounded-[3px] ring-2 ${i <= levelIndex ? "bg-white ring-white" : "ring-white/45"}`}
                />
              ))}
            </div>
            <span className="text-[11px] font-semibold text-white/70">
              {level.name}
              {phase === "racing" ? ` · ${(elapsed / 1000).toFixed(1)}s` : phase === "practice" ? " · practice" : ""}
            </span>
          </div>
          <div className="flex items-center gap-1.5 rounded-full bg-black/45 py-1 pl-1 pr-2.5 text-[13px] font-semibold tabular-nums ring-1 ring-white/15">
            <Avatar user={me} size={24} className="rounded-full" />
            {score ?? "0 – 0"}
            {other && <Avatar user={other} size={24} className="rounded-full" />}
            <span className="ml-1 inline-flex items-center gap-0.5 text-white/60"><Skull className="h-3.5 w-3.5" />{deaths}</span>
          </div>
        </div>

        {/* Lobby: challenge / accept / waiting, floating over the level */}
        {phase === "practice" && lobby && (
          <div className="absolute inset-x-0 top-[calc(max(env(safe-area-inset-top),10px)+56px)] flex justify-center px-3">
            <div
              className={`flex max-w-[92%] items-center gap-2.5 rounded-full py-1.5 pl-4 pr-1.5 text-[13px] ring-1 backdrop-blur-md ${
                lobby.hot ? "bg-black/70 ring-[color-mix(in_oklab,var(--accent)_70%,transparent)]" : "bg-black/55 ring-white/15"
              }`}
            >
              <span className={`truncate ${lobby.hot ? "font-semibold text-[var(--accent-soft)]" : "text-white/80"}`}>{lobby.text}</span>
              <button
                onClick={lobby.button.run}
                disabled={!other}
                className={`h-9 shrink-0 rounded-full px-4 text-[13px] font-semibold transition active:scale-95 disabled:opacity-40 ${
                  lobby.button.primary ? "bg-white text-black" : "bg-white/15 ring-1 ring-white/20"
                }`}
              >
                {"bell" in lobby.button && lobby.button.bell && <BellRing className="mr-1.5 inline h-4 w-4 -translate-y-px" />}
                {lobby.button.label}
              </button>
            </div>
          </div>
        )}
        {error && (
          <p className="absolute inset-x-0 top-[calc(max(env(safe-area-inset-top),10px)+104px)] text-center text-[12.5px] text-red-300">{error}</p>
        )}

        {/* Controls: on top of the game, like a handheld */}
        {touch ? (
          <>
            <div className="absolute bottom-[max(env(safe-area-inset-bottom),14px)] left-[max(env(safe-area-inset-left),16px)] flex gap-3">
              <Pad label="Left" onChange={(d) => (input.current.left = d)}>
                <ArrowLeft className="h-7 w-7" />
              </Pad>
              <Pad label="Right" onChange={(d) => (input.current.right = d)}>
                <ArrowLeft className="h-7 w-7 rotate-180" />
              </Pad>
            </div>
            <div className="absolute bottom-[max(env(safe-area-inset-bottom),14px)] right-[max(env(safe-area-inset-right),16px)]">
              <Pad label="Jump" wide onChange={(d) => (input.current.jump = d)}>
                <ArrowLeft className="h-7 w-7 rotate-90" />
              </Pad>
            </div>
            <p className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-[11px] text-white/45 landscape:hidden">
              Turn your phone sideways for a bigger view
            </p>
          </>
        ) : (
          <p className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-[11.5px] text-white/45">
            <ArrowLeftIcon className="inline h-3 w-3" /> <ArrowRightIcon className="inline h-3 w-3" /> or A D to run · <ArrowUpIcon className="inline h-3 w-3" /> W or Space to jump
          </p>
        )}
      </div>
    </div>
  );
}

const RestartIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
    <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" />
  </svg>
);

/** A hold-to-press button for touch screens (each finger tracked separately). */
function Pad({ label, wide, onChange, children }: { label: string; wide?: boolean; onChange: (down: boolean) => void; children: React.ReactNode }) {
  const [down, setDown] = useState(false);
  const set = (d: boolean) => {
    setDown(d);
    onChange(d);
  };
  return (
    <button
      aria-label={label}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        set(true);
      }}
      onPointerUp={() => set(false)}
      onPointerCancel={() => set(false)}
      onContextMenu={(e) => e.preventDefault()}
      className={`grid h-[68px] touch-none place-items-center rounded-[20px] text-white ring-2 transition-transform ${
        wide ? "w-[96px]" : "w-[84px]"
      } ${down ? "scale-95 bg-white/30 ring-white/80" : "bg-white/[0.07] ring-white/45"}`}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Banner when someone challenges you                                  */
/* ------------------------------------------------------------------ */

export function RaceInviteBanner() {
  const conversations = useChatStore((s) => s.conversations);
  const router = useRouter();
  const path = usePathname();
  const [invite, setInvite] = useState<{ conversationId: string; from: string; key: number } | null>(null);

  useEffect(
    () =>
      onServerEvent((e) => {
        if (e.type !== "raceInvite") return;
        setInvite({ conversationId: e.conversationId, from: e.from, key: Date.now() });
        if (useHome.getState().tab !== "games") useHome.getState().setGamesDot(true);
      }),
    [],
  );
  useEffect(() => {
    if (!invite) return;
    const t = window.setTimeout(() => setInvite(null), 20_000);
    return () => window.clearTimeout(t);
  }, [invite]);

  if (!invite || path === `/c/${invite.conversationId}/race`) return null;
  const who = conversations.find((c) => c.id === invite.conversationId)?.other;
  if (!who) return null;
  return (
    <div
      key={invite.key}
      role="alert"
      className="fixed inset-x-3 top-[max(env(safe-area-inset-top),10px)] z-50 mx-auto flex max-w-md items-center gap-3 rounded-[22px] bg-ui-raised/95 p-2.5 pr-3 shadow-2xl shadow-black/50 ring-1 ring-white/15 backdrop-blur-md animate-[sheet-down_260ms_ease-out]"
    >
      <Avatar user={who} size={40} className="rounded-full" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold">{firstName(who.name)} challenged you <Flag className="inline h-3.5 w-3.5 -translate-y-px" /></span>
        <span className="block truncate text-[12px] text-white/60">Trap Race: first to the door wins</span>
      </span>
      <button
        onClick={() => {
          setInvite(null);
          router.push(`/c/${invite.conversationId}/race`);
        }}
        className="h-9 shrink-0 rounded-full bg-white px-4 text-[13px] font-semibold text-black transition active:scale-95"
      >
        Play
      </button>
      <button
        onClick={() => setInvite(null)}
        aria-label="Dismiss"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/55 transition hover:bg-white/10"
      >
        <CloseIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
