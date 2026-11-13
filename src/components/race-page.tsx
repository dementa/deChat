"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Avatar } from "./avatar";
import { api, onServerEvent, useChat, useChatStore } from "./chat-store";
import { ArrowLeft, CloseIcon } from "./icons";
import { useHome } from "./stores";
import { HEIGHT, LEVELS, RaceWorld, WIDTH, type Colors, type Ghost, type Input } from "@/lib/race-engine";
import type { Race } from "@/lib/types";

const STEP = 1 / 120;
const POS_EVERY_MS = 70;

type Phase = "practice" | "countdown" | "racing" | "done";

function readColors(): Colors {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    bg: "#101116",
    block: v("--b", "#a796dc"),
    blockEdge: v("--accent-soft", "#d2c7fa"),
    accent: v("--accent", "#b9aaf0"),
    danger: "#ff5a6e",
    me: "#ffffff",
    ghost: v("--a", "#7eb3ad"),
  };
}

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
  useLayoutEffect(() => {
    raceRef.current = race;
    phaseRef.current = phase;
    firstRef.current = first;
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
    let colors = readColors();
    const recolor = new MutationObserver(() => (colors = readColors()));
    recolor.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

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
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      w.draw(ctx, colors, g && ph !== "practice" ? { ...g, name: firstRef.current } : null);

      if (ph === "racing" && t - lastSent > POS_EVERY_MS) {
        lastSent = t;
        post(id, { action: "pos", p: [Math.round(w.x), Math.round(w.y), w.facing, w.dead ? 1 : 0] }).catch(() => {});
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      recolor.disconnect();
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
            <h1 className="text-[20px] font-semibold tracking-[-0.03em]">🏁 Trap Race</h1>
            <p className="truncate text-[11.5px] text-white/70">
              Level {(race?.level ?? 0) + 1} · {level.name}
              {race ? ` · Round ${race.round}` : ""}
            </p>
          </div>
          {other && (
            <div className="flex shrink-0 items-center gap-2">
              <Avatar user={me} size={28} className="rounded-full ring-2 ring-black/30" />
              {score && <span className="text-[15px] font-semibold tabular-nums">{score}</span>}
              <Avatar user={other} size={28} className="rounded-full ring-2 ring-black/30" />
            </div>
          )}
        </header>

        <div className="flex min-h-0 flex-1 flex-col items-center px-3 pb-3 lg:px-6">
          <div
            className="relative mx-auto overflow-hidden rounded-[18px] ring-1 ring-white/15"
            style={{ aspectRatio: `${WIDTH} / ${HEIGHT}`, width: `min(100%, calc((100dvh - ${touch ? 330 : 250}px) * ${WIDTH / HEIGHT}))` }}
          >
            <canvas ref={canvas} className="block h-full w-full touch-none" aria-label={`Trap Race level: ${level.name}`} />

            {/* Top-left: deaths and timer */}
            <div className="pointer-events-none absolute left-2.5 top-2 flex gap-2 text-[11px] font-semibold tabular-nums text-white/80">
              <span className="rounded-full bg-black/45 px-2 py-0.5">💀 {deaths}</span>
              {phase === "racing" && <span className="rounded-full bg-black/45 px-2 py-0.5">{(elapsed / 1000).toFixed(1)}s</span>}
              {phase === "practice" && <span className="rounded-full bg-black/45 px-2 py-0.5">Practice</span>}
            </div>

            {phase === "countdown" && (
              <div className="absolute inset-0 grid place-items-center bg-black/35">
                <span key={count} className="text-[64px] font-bold animate-[pop-in_250ms_ease-out]">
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
              <div className="absolute inset-0 grid place-items-center bg-black/55 p-4 text-center animate-[fade-in_200ms_ease-out]">
                <div>
                  <p className="text-[34px] font-bold tracking-[-0.03em]">{iWon ? "You win! 🏆" : `${first} wins`}</p>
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

          {/* Status / ready */}
          <div className="mt-3 flex min-h-[44px] w-full max-w-xl flex-wrap items-center justify-center gap-2 text-center text-[13px]">
            {!loaded ? null : phase === "practice" ? (
              !race || (!myReady && !theirReady) ? (
                <>
                  <span className="text-white/70">{level.hint}</span>
                  <button
                    onClick={() => act({ action: "ready" })}
                    disabled={!other}
                    className="h-10 rounded-full bg-white px-5 text-[14px] font-semibold text-black transition active:scale-95 disabled:opacity-40"
                  >
                    Race {first}
                  </button>
                </>
              ) : myReady && theirReady && !theyreHere ? (
                <>
                  <span className="text-white/75">{first} accepted! Waiting for them to open the game…</span>
                  <button
                    onClick={() => act({ action: "invite" })}
                    className="h-9 rounded-full bg-white/15 px-4 text-[13px] font-semibold ring-1 ring-white/20 transition hover:bg-white/25"
                  >
                    🔔 Call {first}
                  </button>
                </>
              ) : myReady && !theirReady ? (
                <>
                  <span className="text-white/75">Waiting for {first}… practice while you wait.</span>
                  <button
                    onClick={() => act({ action: "invite" })}
                    className="h-9 rounded-full bg-white/15 px-4 text-[13px] font-semibold ring-1 ring-white/20 transition hover:bg-white/25"
                  >
                    🔔 Nudge
                  </button>
                </>
              ) : (
                <>
                  <span className="font-medium text-[var(--accent-soft)]">{first} challenged you!</span>
                  <button
                    onClick={() => act({ action: "ready" })}
                    className="h-10 rounded-full bg-white px-5 text-[14px] font-semibold text-black transition active:scale-95"
                  >
                    I&apos;m ready
                  </button>
                </>
              )
            ) : phase === "countdown" ? (
              <span className="text-white/75">Get ready… first to the door wins.</span>
            ) : phase === "racing" ? (
              <span className="text-white/75">Go go go! {first} is the see-through one.</span>
            ) : null}
            {error && <span className="w-full text-red-300">{error}</span>}
          </div>

          {!touch && (
            <p className="mt-1 text-[11.5px] text-white/45">← → or A D to run · ↑ W or Space to jump</p>
          )}

          {/* Touch controls */}
          {touch && (
            <div className="mt-auto flex w-full max-w-xl select-none items-end justify-between pb-[max(env(safe-area-inset-bottom),6px)] pt-2">
              <div className="flex gap-3">
                <Pad label="Left" onChange={(d) => (input.current.left = d)}>
                  <ArrowLeft className="h-7 w-7" />
                </Pad>
                <Pad label="Right" onChange={(d) => (input.current.right = d)}>
                  <ArrowLeft className="h-7 w-7 rotate-180" />
                </Pad>
              </div>
              <Pad label="Jump" wide onChange={(d) => (input.current.jump = d)}>
                <span className="text-[15px] font-bold">JUMP</span>
              </Pad>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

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
      className={`grid h-[72px] touch-none place-items-center rounded-[22px] ring-1 ring-white/20 backdrop-blur-md transition-transform ${
        wide ? "w-[110px]" : "w-[72px]"
      } ${down ? "scale-95 bg-white/35" : "bg-white/15"}`}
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
      className="fixed inset-x-3 top-[max(env(safe-area-inset-top),10px)] z-50 mx-auto flex max-w-md items-center gap-3 rounded-[22px] bg-[#18181b]/95 p-2.5 pr-3 shadow-2xl shadow-black/50 ring-1 ring-white/15 backdrop-blur-md animate-[sheet-down_260ms_ease-out]"
    >
      <Avatar user={who} size={40} className="rounded-full" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold">{firstName(who.name)} challenged you 🏁</span>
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
