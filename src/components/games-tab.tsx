"use client";

import { Flag } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Avatar } from "./avatar";
import { api, onServerEvent, useChat } from "./chat-store";
import { ArrowLeft, GamepadIcon, SearchIcon } from "./icons";
import { firstName } from "./race-page";
import { TAB_BAR_SPACE } from "./home-tabs";
import { LEVELS } from "@/lib/race-engine";
import type { Race } from "@/lib/types";

/** Every game you can challenge someone to. New games go here. */
const GAMES = [
  {
    id: "race",
    name: "Trap Race",
    tagline: "First to the door wins. The level fights back.",
    Icon: Flag,
    art: "linear-gradient(160deg, #fdb757 0 55%, #9a6a05 55%)",
    path: (conversationId: string) => `/c/${conversationId}/race`,
  },
] as const;

type Game = (typeof GAMES)[number];

export function GamesTab() {
  const { me, conversations, circle, online, openChatWith } = useChat();
  const router = useRouter();
  const [races, setRaces] = useState<Race[]>([]);
  const [picking, setPicking] = useState<Game | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  // My matches, kept live.
  useEffect(() => {
    api<{ races: Race[] }>("/api/races")
      .then((r) => setRaces(r.races))
      .catch(() => {});
    return onServerEvent((e) => {
      if (e.type !== "race") return;
      setRaces((all) => {
        const rest = all.filter((r) => r.conversationId !== e.conversationId);
        return e.race ? [e.race, ...rest] : rest;
      });
    });
  }, []);

  const otherIn = (r: Race) => {
    const otherId = r.players.find((id) => id !== me.id);
    return conversations.find((c) => c.id === r.conversationId)?.other ?? circle.circle.find((u) => u.id === otherId);
  };

  const people = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...circle.circle]
      .filter((u) => !q || u.name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q))
      .sort((a, b) => Number(online.has(b.id)) - Number(online.has(a.id)) || a.name.localeCompare(b.name));
  }, [circle.circle, online, query]);

  const challenge = async (game: Game, userId: string) => {
    setBusy(userId);
    try {
      const existing = conversations.find((c) => c.other.id === userId);
      const conversationId = existing?.id ?? (await openChatWith(userId));
      router.push(`${game.path(conversationId)}?challenge=1`);
    } catch {
      setBusy(null);
    }
  };

  /* Step 2: who to play with */
  if (picking) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <header className="gradient-home shrink-0 rounded-b-[30px] px-5 pb-5 pt-[max(env(safe-area-inset-top),20px)] lg:mx-3 lg:mt-3 lg:rounded-[28px] lg:pt-5">
          <button
            onClick={() => {
              setPicking(null);
              setQuery("");
            }}
            aria-label="Back to games"
            className="mt-2 grid h-9 w-9 place-items-center rounded-full bg-black/20 ring-1 ring-white/20"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h1 className="mt-4 text-[28px] font-semibold leading-none tracking-[-0.03em]">
            <picking.Icon className="mr-2 inline h-7 w-7 -translate-y-0.5" />{picking.name}
          </h1>
          <p className="mt-2 text-[12.5px] text-white/75">Who do you want to play?</p>
          <label className="mt-4 flex h-11 items-center gap-2 rounded-full bg-black/25 px-4 ring-1 ring-white/20 focus-within:ring-white/40">
            <SearchIcon className="h-4 w-4 text-white/60" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your circle"
              className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-white/50"
            />
          </label>
        </header>
        <ul className={`no-scrollbar flex-1 overflow-y-auto px-4 pt-3 ${TAB_BAR_SPACE}`}>
          {people.map((u) => (
            <li key={u.id}>
              <button
                onClick={() => void challenge(picking, u.id)}
                disabled={!!busy}
                className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-3 rounded-2xl px-1 py-2.5 text-left transition hover:bg-white/[0.04] disabled:opacity-60"
              >
                <Avatar user={u} size={42} online={online.has(u.id)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14.5px] font-semibold">{u.name}</span>
                  <span className="block text-[12px] text-white/45">{online.has(u.id) ? "Online now" : `@${u.username}`}</span>
                </span>
                <span className="h-8 shrink-0 rounded-full bg-white px-3.5 text-[12.5px] font-semibold leading-8 text-black">
                  {busy === u.id ? "…" : "Play"}
                </span>
              </button>
            </li>
          ))}
          {people.length === 0 && (
            <li className="py-10 text-center text-[13.5px] text-white/50">
              {circle.circle.length ? "Nobody matches that." : "Add friends to your circle first, then challenge them."}
            </li>
          )}
        </ul>
      </div>
    );
  }

  /* Step 1: pick a game (and see matches in progress) */
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="gradient-home shrink-0 rounded-b-[30px] px-5 pb-6 pt-[max(env(safe-area-inset-top),20px)] lg:mx-3 lg:mt-3 lg:rounded-[28px] lg:pt-5">
        <h1 className="mt-4 flex items-center gap-2.5 text-[34px] font-semibold leading-none tracking-[-0.03em]">
          <GamepadIcon className="h-8 w-8" /> Games
        </h1>
        <p className="mt-2 text-[12.5px] text-white/75">Pick a game, pick a friend, play head to head.</p>
      </header>
      <div className={`no-scrollbar flex-1 overflow-y-auto px-4 pt-4 ${TAB_BAR_SPACE}`}>
        {races.length > 0 && (
          <section className="mb-5">
            <h2 className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Your matches</h2>
            <ul className="space-y-2">
              {races.map((r) => {
                const who = otherIn(r);
                if (!who) return null;
                const first = firstName(who.name);
                const meReady = r.ready.includes(me.id);
                const themReady = r.ready.includes(who.id);
                // Their move is waiting on me: highlight it.
                const theyWait = r.state === "waiting" && themReady;
                const status =
                  r.state === "running"
                    ? "Racing now"
                    : r.state === "done"
                      ? r.winner === me.id
                        ? "You won the last round"
                        : `${first} won the last round`
                      : themReady && meReady
                        ? `${first} accepted · tap to start`
                        : themReady
                          ? `${first} challenged you`
                          : meReady
                            ? `Waiting for ${first}`
                            : `Round ${r.round}`;
                return (
                  <li key={r.conversationId}>
                    <button
                      onClick={() => router.push(`/c/${r.conversationId}/race`)}
                      className={`flex w-full items-center gap-3 rounded-2xl p-3 text-left ring-1 transition hover:bg-white/[0.08] ${
                        theyWait ? "bg-white/[0.09] ring-[color-mix(in_oklab,var(--accent)_60%,transparent)]" : "bg-white/[0.05] ring-white/10"
                      }`}
                    >
                      <Avatar user={who} size={44} online={online.has(who.id)} ring="border-ui-raised" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14.5px] font-semibold"><Flag className="mr-1 inline h-3.5 w-3.5 -translate-y-px" />Trap Race with {first}</span>
                        <span className={`block truncate text-[12px] ${theyWait ? "font-medium text-[var(--accent-soft)]" : "text-white/55"}`}>
                          {status} · Level {r.level + 1} · {r.wins[me.id] ?? 0}–{r.wins[who.id] ?? 0}
                        </span>
                      </span>
                      <span className="h-8 shrink-0 rounded-full bg-white px-3.5 text-[12.5px] font-semibold leading-8 text-black">
                        {theyWait ? "Play" : "Open"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <h2 className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Pick a game</h2>
        <div className="grid grid-cols-2 gap-3">
          {GAMES.map((g) => (
            <button
              key={g.id}
              onClick={() => setPicking(g)}
              className="overflow-hidden rounded-[22px] bg-white/[0.06] text-left ring-1 ring-white/10 transition hover:bg-white/[0.09] active:scale-[0.98]"
            >
              <span className="grid aspect-[4/3] place-items-center text-white" style={{ background: g.art }}>
                <g.Icon className="h-11 w-11 drop-shadow" strokeWidth={1.8} />
              </span>
              <span className="block p-3">
                <span className="block text-[14.5px] font-semibold">{g.name}</span>
                <span className="mt-0.5 block text-[11.5px] leading-snug text-white/55">{g.tagline}</span>
                <span className="mt-2 block text-[11px] text-white/40">2 players · {LEVELS.length} levels</span>
              </span>
            </button>
          ))}
          <div className="grid place-items-center rounded-[22px] border border-dashed border-white/15 p-4 text-center text-[12px] text-white/40">
            More games
            <br />
            coming soon
          </div>
        </div>
      </div>
    </div>
  );
}
