import "server-only";
import type { ServerEvent } from "@/lib/types";
import { circleIds } from "./circle";

type Send = (event: ServerEvent) => void;
type Queued = { seq: number; event: ServerEvent };
type Poller = { queue: Queued[]; waiters: Set<() => void>; lastSeen: number };

const POLL_WAIT_MS = 25_000;
const POLLER_TTL_MS = 40_000; // offline if no poll for this long
const QUEUE_MAX = 500;

/**
 * In-process pub/sub for live updates. Two transports:
 *  - SSE streams (preferred)
 *  - long-polling (fallback for proxies/tunnels that buffer streams)
 */
class Hub {
  private streams = new Map<string, Set<Send>>();
  /** How to end each open stream (on shutdown). */
  private closers = new Set<() => void>();
  private pollers = new Map<string, Poller>();
  private seq = 0;

  constructor() {
    setInterval(() => this.sweep(), 10_000).unref?.();
  }

  isOnline(userId: string) {
    return this.streams.has(userId) || this.pollers.has(userId);
  }

  onlineIds() {
    return [...new Set([...this.streams.keys(), ...this.pollers.keys()])];
  }

  /** Register an SSE stream; returns its disconnect function. */
  connect(userId: string, send: Send, close?: () => void) {
    const wasOnline = this.isOnline(userId);
    let set = this.streams.get(userId);
    if (!set) this.streams.set(userId, (set = new Set()));
    set.add(send);
    if (close) this.closers.add(close);
    if (!wasOnline) this.announce(userId, true);

    return () => {
      if (close) this.closers.delete(close);
      const s = this.streams.get(userId);
      if (!s?.delete(send)) return;
      if (s.size === 0) this.streams.delete(userId);
      if (!this.isOnline(userId)) this.announce(userId, false);
    };
  }

  /**
   * Long-poll: resolves with events after `cursor`, waiting up to 25s for one.
   * cursor 0 starts a session and returns a "hello" snapshot.
   */
  async poll(userId: string, cursor: number, signal: AbortSignal): Promise<{ cursor: number; events: ServerEvent[] }> {
    let p = this.pollers.get(userId);
    if (!p) {
      const wasOnline = this.isOnline(userId);
      p = { queue: [], waiters: new Set(), lastSeen: Date.now() };
      this.pollers.set(userId, p);
      if (!wasOnline) this.announce(userId, true);
    }
    p.lastSeen = Date.now();

    const hello = (): { cursor: number; events: ServerEvent[] } => ({
      cursor: this.seq,
      events: [this.hello(userId)],
    });
    // New session, or the client fell behind what we kept: send a snapshot so it resyncs.
    if (cursor <= 0 || cursor > this.seq || (p.queue.length && cursor < p.queue[0].seq - 1)) return hello();

    const pending = () => p!.queue.filter((q) => q.seq > cursor);
    if (!pending().length && !signal.aborted) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          p!.waiters.delete(done);
          resolve();
        };
        const timer = setTimeout(done, POLL_WAIT_MS);
        p!.waiters.add(done);
        signal.addEventListener("abort", done, { once: true });
      });
    }
    p.lastSeen = Date.now();
    const events = pending();
    return { cursor: events.length ? events[events.length - 1].seq : cursor, events: events.map((q) => q.event) };
  }

  private deliver(userId: string, event: ServerEvent) {
    this.streams.get(userId)?.forEach((send) => safe(send, event));
    const p = this.pollers.get(userId);
    if (p) {
      p.queue.push({ seq: ++this.seq, event });
      if (p.queue.length > QUEUE_MAX) p.queue.splice(0, p.queue.length - QUEUE_MAX);
      [...p.waiters].forEach((wake) => wake());
    }
  }

  publish(userIds: Iterable<string>, event: ServerEvent) {
    for (const id of new Set(userIds)) this.deliver(id, event);
  }

  /** Presence is private: only people in your circle see you come and go. */
  announce(userId: string, online: boolean) {
    this.publish(circleIds(userId).filter((id) => this.isOnline(id)), { type: "presence", userId, online });
  }

  /** Snapshot for a (re)connecting client: which of their circle is online. */
  hello(userId: string): ServerEvent {
    return { type: "hello", online: circleIds(userId).filter((id) => this.isOnline(id)) };
  }

  /**
   * The server is stopping (a deploy): end every live connection now so the restart takes
   * a second, not the 90 s systemd waits before killing us. Clients reconnect and catch up.
   */
  shutdown() {
    for (const close of [...this.closers]) close();
    for (const p of this.pollers.values()) [...p.waiters].forEach((wake) => wake());
  }

  private sweep() {
    const cutoff = Date.now() - POLLER_TTL_MS;
    for (const [userId, p] of this.pollers) {
      if (p.waiters.size === 0 && p.lastSeen < cutoff) {
        this.pollers.delete(userId);
        if (!this.isOnline(userId)) this.announce(userId, false);
      }
    }
  }
}

function safe(send: Send, event: ServerEvent) {
  try {
    send(event);
  } catch {
    // Stream already closed; its cleanup will remove it.
  }
}

const g = globalThis as unknown as { __dechatHub3?: Hub };
export const hub = (g.__dechatHub3 ??= new Hub());
