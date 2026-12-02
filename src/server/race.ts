import "server-only";
import type { Race } from "@/lib/types";
import { LEVELS } from "@/lib/race-engine";
import { hub } from "./realtime";
import { track } from "./analytics";

/**
 * Trap Race matches, one per chat, kept in memory (a restart just ends them).
 * The server only referees: who's ready, when the round starts, and who reached
 * the door first. Each player's own game runs in their browser.
 */

const COUNTDOWN_MS = 3500;
/** A finish sooner than this after the start can't be real. */
const MIN_RUN_MS = 1500;
const IDLE_MS = 30 * 60_000;

type Room = Race & { touchedAt: number };

class Races {
  private rooms = new Map<string, Room>();

  constructor() {
    setInterval(() => {
      const cutoff = Date.now() - IDLE_MS;
      for (const [id, r] of this.rooms) if (r.touchedAt < cutoff) this.rooms.delete(id);
    }, 60_000).unref?.();
  }

  get(conversationId: string): Race | null {
    const r = this.rooms.get(conversationId);
    if (!r) return null;
    const race: Race & { touchedAt?: number } = { ...r };
    delete race.touchedAt;
    return race;
  }

  /** Matches I'm in. */
  forUser(userId: string): Race[] {
    return [...this.rooms.values()].filter((r) => r.players.includes(userId)).map((r) => this.get(r.conversationId)!);
  }

  private publish(conversationId: string) {
    const r = this.rooms.get(conversationId);
    const players = r?.players ?? [];
    if (r) r.touchedAt = Date.now();
    hub.publish(players, { type: "race", conversationId, race: this.get(conversationId), serverNow: Date.now() });
  }

  /** I'm in and ready. Starts the countdown once both are. Returns true if this created a new match. */
  ready(conversationId: string, me: string, other: string): boolean {
    let r = this.rooms.get(conversationId);
    const created = !r;
    if (!r) {
      r = {
        conversationId,
        players: [me, other],
        level: 0,
        round: 1,
        state: "waiting",
        ready: [],
        present: [],
        startAt: null,
        winner: null,
        time: null,
        wins: { [me]: 0, [other]: 0 },
        touchedAt: Date.now(),
      };
      this.rooms.set(conversationId, r);
    }
    if (r.state === "waiting" && !r.ready.includes(me)) r.ready.push(me);
    if (!r.present.includes(me)) r.present.push(me);
    this.maybeStart(r);
    this.publish(conversationId);
    return created;
  }

  /** I opened the game screen. */
  here(conversationId: string, me: string) {
    const r = this.rooms.get(conversationId);
    if (!r || r.present.includes(me)) return;
    r.present.push(me);
    this.maybeStart(r);
    this.publish(conversationId);
  }

  private maybeStart(r: Room) {
    if (r.state === "waiting" && r.ready.length === 2 && r.present.length === 2) {
      r.state = "running";
      r.startAt = Date.now() + COUNTDOWN_MS;
      track(r.players[0], "race", "start", null, { level: r.level });
    }
  }

  /** I closed the game screen. A challenge stays open; mid-round, leaving forfeits. */
  leave(conversationId: string, me: string) {
    const r = this.rooms.get(conversationId);
    if (!r) return;
    r.present = r.present.filter((id) => id !== me);
    if (r.state === "running") {
      const other = r.players.find((id) => id !== me)!;
      this.win(r, other, null);
    }
    this.publish(conversationId);
  }

  /** I reached the door. The first one the server hears about wins. */
  finish(conversationId: string, me: string): string | null {
    const r = this.rooms.get(conversationId);
    if (!r || r.state !== "running" || !r.startAt) return "No race is running";
    const ran = Date.now() - r.startAt;
    if (ran < MIN_RUN_MS) return "Too fast";
    this.win(r, me, ran);
    this.publish(conversationId);
    return null;
  }

  private win(r: Room, winner: string, time: number | null) {
    r.state = "done";
    r.winner = winner;
    r.time = time;
    r.wins[winner] = (r.wins[winner] ?? 0) + 1;
    r.ready = [];
  }

  /** On to the next level; whoever asks is ready for it. */
  next(conversationId: string, me: string) {
    const r = this.rooms.get(conversationId);
    if (!r || r.state !== "done") return;
    r.level = (r.level + 1) % LEVELS.length;
    r.round++;
    r.state = "waiting";
    r.ready = [me];
    if (!r.present.includes(me)) r.present.push(me);
    r.startAt = null;
    r.winner = null;
    r.time = null;
    this.publish(conversationId);
  }

  end(conversationId: string) {
    const r = this.rooms.get(conversationId);
    if (!r) return;
    this.rooms.delete(conversationId);
    hub.publish(r.players, { type: "race", conversationId, race: null, serverNow: Date.now() });
  }
}

const g = globalThis as unknown as { __dechatRaces2?: Races };
export const races = (g.__dechatRaces2 ??= new Races());
