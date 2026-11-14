/**
 * Trap Race: a tiny platformer where the level fights back. Pure TypeScript —
 * levels, physics and drawing — so it runs the same for both racers.
 *
 * Coordinates: tiles are 32px; rects in level data are inclusive tile ranges
 * [x0, y0, x1, y1]. Each racer runs their own copy of the level, so traps
 * only react to you; the other racer is drawn as a ghost from their updates.
 */

export const TILE = 32;
export const COLS = 24;
export const ROWS = 14;
export const WIDTH = COLS * TILE;
export const HEIGHT = ROWS * TILE;

const PW = 20; // player size
const PH = 26;
const RUN = 220;
const JUMP = 620;
const GRAVITY = 2000;
const MAX_FALL = 900;
const COYOTE = 0.08; // can still jump this long after walking off a ledge
const JUMP_BUFFER = 0.1; // a jump pressed just before landing still counts

type R = [number, number, number, number];
type When = { x0: number; x1: number; y0?: number; y1?: number; grounded?: boolean };

type Trap =
  | { kind: "collapse"; when: When; tiles: R; delay?: number }
  | { kind: "spikes"; when: When; tiles: R; delay?: number }
  | { kind: "moveExit"; when: When; to: [number, number] }
  | { kind: "crusher"; when: When; tiles: R; delay?: number; rise?: boolean }
  | { kind: "appear"; when: When; tiles: R }
  | { kind: "shooter"; when: When; row: number; fromRight: boolean; speed: number; delay?: number };

export type Level = {
  name: string;
  hint: string;
  solids: R[];
  spikes?: R[];
  start: [number, number];
  exit: [number, number];
  traps: Trap[];
};

export const LEVELS: Level[] = [
  {
    name: "Warm-up",
    hint: "Just run to the door. Easy.",
    solids: [[0, 12, 23, 13]],
    start: [2, 11],
    exit: [21, 11],
    traps: [
      { kind: "collapse", when: { x0: 9, x1: 23 }, tiles: [11, 12, 13, 13] },
      { kind: "spikes", when: { x0: 18, x1: 23 }, tiles: [19, 11, 20, 11] },
    ],
  },
  {
    name: "Look up",
    hint: "Nothing above you. Probably.",
    solids: [[0, 12, 23, 13]],
    start: [2, 11],
    exit: [21, 11],
    traps: [
      { kind: "crusher", when: { x0: 7, x1: 10 }, tiles: [8, 0, 9, 1] },
      { kind: "moveExit", when: { x0: 18, x1: 23 }, to: [5, 11] },
    ],
  },
  {
    name: "Trust issues",
    hint: "The floor is solid. Promise.",
    solids: [[0, 12, 23, 13]],
    start: [2, 11],
    exit: [22, 11],
    traps: [
      { kind: "collapse", when: { x0: 14, x1: 16, grounded: true }, tiles: [14, 12, 16, 13], delay: 0.12 },
      { kind: "shooter", when: { x0: 17, x1: 23 }, row: 11, fromRight: true, speed: 260, delay: 0.3 },
    ],
  },
  {
    name: "Patience",
    hint: "Good things come to those who wait.",
    solids: [[0, 12, 23, 13]],
    spikes: [[6, 11, 7, 11]],
    start: [2, 11],
    exit: [21, 11],
    traps: [
      { kind: "spikes", when: { x0: 8, x1: 12 }, tiles: [10, 11, 11, 11] },
      { kind: "crusher", when: { x0: 18, x1: 23 }, tiles: [20, 0, 22, 1], delay: 0.15, rise: true },
    ],
  },
  {
    name: "Catch me",
    hint: "The door is right there.",
    solids: [
      [0, 12, 23, 13],
      [12, 10, 13, 11],
      [15, 8, 16, 8],
      [19, 6, 22, 6],
    ],
    start: [2, 11],
    exit: [22, 11],
    traps: [
      { kind: "moveExit", when: { x0: 19, x1: 23, y0: 9, y1: 11 }, to: [21, 5] },
      { kind: "collapse", when: { x0: 15, x1: 16, y1: 7, grounded: true }, tiles: [19, 6, 19, 6], delay: 0.25 },
    ],
  },
];

export type Input = { left: boolean; right: boolean; jump: boolean };

type Box = { x: number; y: number; w: number; h: number };
const hit = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const cells = ([x0, y0, x1, y1]: R) => {
  const out: [number, number][] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push([x, y]);
  return out;
};
const rectBox = ([x0, y0, x1, y1]: R): Box => ({ x: x0 * TILE, y: y0 * TILE, w: (x1 - x0 + 1) * TILE, h: (y1 - y0 + 1) * TILE });
const exitBox = ([x, y]: [number, number]): Box => ({ x: x * TILE + 4, y: (y + 1) * TILE - 44, w: TILE - 8, h: 44 });

/** One trap's live state for the current attempt. */
type Live = {
  trap: Trap;
  fired: boolean;
  t: number; // seconds since it fired
  // crusher
  box?: Box;
  vy?: number;
  phase?: "idle" | "down" | "rest" | "up" | "done";
  restT?: number;
  // shooter
  shot?: Box | null;
  // collapse
  drop?: number;
  dropV?: number;
  // moveExit
  from?: [number, number];
};

export type Particle = { x: number; y: number; vx: number; vy: number; life: number };

export class RaceWorld {
  level: Level;
  /** 1 = solid tile, from the level's static solids. */
  private base: Uint8Array;
  private live: Live[] = [];
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  grounded = false;
  facing: 1 | -1 = 1;
  dead = false;
  deadT = 0;
  won = false;
  deaths = 0;
  private coyote = 0;
  private buffer = 0;
  private jumpHeld = false;
  exit: [number, number] = [0, 0];
  private exitAnim = 1;
  private exitFrom: [number, number] = [0, 0];
  particles: Particle[] = [];
  time = 0;

  constructor(levelIndex: number) {
    this.level = LEVELS[((levelIndex % LEVELS.length) + LEVELS.length) % LEVELS.length];
    this.base = new Uint8Array(COLS * ROWS);
    for (const r of this.level.solids) for (const [x, y] of cells(r)) this.base[y * COLS + x] = 1;
    this.respawn();
  }

  /** Back to the start with every trap re-armed. */
  respawn() {
    const [sx, sy] = this.level.start;
    this.x = sx * TILE + (TILE - PW) / 2;
    this.y = (sy + 1) * TILE - PH;
    this.vx = this.vy = 0;
    this.grounded = false;
    this.facing = 1;
    this.dead = false;
    this.won = false;
    this.coyote = this.buffer = 0;
    this.exit = [...this.level.exit];
    this.exitFrom = [...this.level.exit];
    this.exitAnim = 1;
    this.live = this.level.traps.map((trap) => {
      const l: Live = { trap, fired: false, t: 0 };
      if (trap.kind === "crusher") {
        l.box = rectBox(trap.tiles);
        l.vy = 0;
        l.phase = "idle";
      }
      if (trap.kind === "collapse") l.drop = l.dropV = 0;
      return l;
    });
  }

  private delay(l: Live) {
    return "delay" in l.trap ? (l.trap.delay ?? 0) : 0;
  }

  /** Is this tile solid right now? (static tiles, minus collapsed ones, plus appeared ones) */
  private solidAt(cx: number, cy: number) {
    if (cx < 0 || cx >= COLS || cy < 0 || cy >= ROWS) return false;
    let s = this.base[cy * COLS + cx] === 1;
    for (const l of this.live) {
      if (!l.fired) continue;
      const tr = l.trap;
      if (tr.kind === "collapse" && l.t >= this.delay(l) && inR(tr.tiles, cx, cy)) s = false;
      if (tr.kind === "appear" && inR(tr.tiles, cx, cy)) s = true;
    }
    return s;
  }

  /** Every solid box overlapping `b`. */
  private solidsNear(b: Box): Box[] {
    const out: Box[] = [];
    const x0 = Math.floor(b.x / TILE) - 1, x1 = Math.floor((b.x + b.w) / TILE) + 1;
    const y0 = Math.floor(b.y / TILE) - 1, y1 = Math.floor((b.y + b.h) / TILE) + 1;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) if (this.solidAt(x, y)) out.push({ x: x * TILE, y: y * TILE, w: TILE, h: TILE });
    // A crusher on its way down isn't something to stand on: it's what kills you.
    for (const l of this.live) if (l.box && l.phase !== "down") out.push(l.box);
    return out;
  }

  private kill() {
    if (this.dead || this.won) return;
    this.dead = true;
    this.deadT = 0;
    this.deaths++;
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      const sp = 120 + Math.random() * 180;
      this.particles.push({ x: this.x + PW / 2, y: this.y + PH / 2, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120, life: 0.7 });
    }
  }

  /** Advance one fixed step. Returns "win" the moment you reach the door. */
  step(dt: number, input: Input, frozen = false): "win" | null {
    this.time += dt;
    for (const p of this.particles) {
      p.vy += GRAVITY * 0.6 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    this.stepTraps(dt);

    if (this.dead) {
      this.deadT += dt;
      if (this.deadT > 0.65) this.respawn();
      return null;
    }
    if (this.won || frozen) {
      this.vx = 0;
      return null;
    }

    // Run (full air control: this is a precision game).
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    this.vx = dir * RUN;
    if (dir) this.facing = dir as 1 | -1;

    // Jump with coyote time and a small input buffer.
    if (input.jump && !this.jumpHeld) this.buffer = JUMP_BUFFER;
    this.jumpHeld = input.jump;
    this.buffer -= dt;
    this.coyote = this.grounded ? COYOTE : this.coyote - dt;
    if (this.buffer > 0 && this.coyote > 0) {
      this.vy = -JUMP;
      this.buffer = 0;
      this.coyote = 0;
    }
    // Let go early for a short hop.
    if (!input.jump && this.vy < -JUMP * 0.45) this.vy = -JUMP * 0.45;

    this.vy = Math.min(MAX_FALL, this.vy + GRAVITY * dt);

    // Move on each axis and push out of anything solid.
    this.x += this.vx * dt;
    this.x = Math.max(0, Math.min(WIDTH - PW, this.x));
    let me = this.box();
    for (const s of this.solidsNear(me)) {
      if (!hit(me, s)) continue;
      if (this.vx > 0) this.x = s.x - PW;
      else if (this.vx < 0) this.x = s.x + s.w;
      me = this.box();
    }
    this.y += this.vy * dt;
    this.grounded = false;
    me = this.box();
    for (const s of this.solidsNear(me)) {
      if (!hit(me, s)) continue;
      if (this.vy > 0) {
        this.y = s.y - PH;
        this.grounded = true;
      } else if (this.vy < 0) this.y = s.y + s.h;
      this.vy = 0;
      me = this.box();
    }
    // Still inside something (a crusher landed on you): squashed.
    for (const s of this.solidsNear(me)) if (hit(shrink(me, 3), s)) this.kill();

    this.fireTraps();
    this.checkDanger();
    if (this.y > HEIGHT + 40) this.kill();

    if (!this.dead && this.exitAnim >= 1 && hit(this.box(), exitBox(this.exit))) {
      this.won = true;
      return "win";
    }
    return null;
  }

  box(): Box {
    return { x: this.x, y: this.y, w: PW, h: PH };
  }

  private fireTraps() {
    const cx = Math.floor((this.x + PW / 2) / TILE);
    const cy = Math.floor((this.y + PH / 2) / TILE);
    for (const l of this.live) {
      if (l.fired) continue;
      const w = l.trap.when;
      if (cx < w.x0 || cx > w.x1) continue;
      if (w.y0 !== undefined && cy < w.y0) continue;
      if (w.y1 !== undefined && cy > w.y1) continue;
      if (w.grounded && !this.grounded) continue;
      l.fired = true;
      l.t = 0;
      if (l.trap.kind === "moveExit") {
        this.exitFrom = [...this.exit];
        this.exit = [...l.trap.to];
        this.exitAnim = 0;
      }
    }
  }

  private stepTraps(dt: number) {
    if (this.exitAnim < 1) this.exitAnim = Math.min(1, this.exitAnim + dt / 0.25);
    for (const l of this.live) {
      if (!l.fired) continue;
      l.t += dt;
      const tr = l.trap;
      const armed = l.t >= this.delay(l);
      if (tr.kind === "collapse" && armed) {
        l.dropV = (l.dropV ?? 0) + GRAVITY * dt;
        l.drop = (l.drop ?? 0) + l.dropV * dt;
      }
      if (tr.kind === "crusher" && l.box) {
        if (l.phase === "idle" && armed) l.phase = "down";
        if (l.phase === "down") {
          l.vy = Math.min(1400, (l.vy ?? 0) + GRAVITY * 1.5 * dt);
          l.box.y += l.vy * dt;
          // Stop on the first static tile under it.
          const below = Math.floor((l.box.y + l.box.h) / TILE);
          const x0 = Math.floor(l.box.x / TILE), x1 = Math.floor((l.box.x + l.box.w - 1) / TILE);
          let landed = below >= ROWS;
          for (let x = x0; x <= x1 && !landed; x++) if (this.base[below * COLS + x]) landed = true;
          if (landed) {
            l.box.y = Math.min(below, ROWS) * TILE - l.box.h;
            l.phase = tr.rise ? "rest" : "done";
            l.restT = 0;
          }
        } else if (l.phase === "rest") {
          l.restT = (l.restT ?? 0) + dt;
          if (l.restT > 0.6) l.phase = "up";
        } else if (l.phase === "up") {
          const top = tr.tiles[1] * TILE;
          l.box.y = Math.max(top, l.box.y - 260 * dt);
          if (l.box.y <= top) l.phase = "done";
        }
      }
      if (tr.kind === "shooter" && armed && l.shot === undefined) {
        const y = (tr.row + 1) * TILE - 16;
        l.shot = { x: tr.fromRight ? WIDTH : -24, y, w: 24, h: 10 };
      }
      if (tr.kind === "shooter" && l.shot) {
        l.shot.x += (tr.fromRight ? -1 : 1) * tr.speed * dt;
        if (l.shot.x < -40 || l.shot.x > WIDTH + 40) l.shot = null;
      }
    }
  }

  private checkDanger() {
    const me = shrink(this.box(), 2);
    for (const r of this.level.spikes ?? []) for (const [x, y] of cells(r)) if (hit(me, spikeBox(x, y))) return this.kill();
    for (const l of this.live) {
      if (!l.fired) continue;
      const tr = l.trap;
      if (tr.kind === "spikes" && l.t >= this.delay(l) + 0.04)
        for (const [x, y] of cells(tr.tiles)) if (hit(me, spikeBox(x, y))) return this.kill();
      if (tr.kind === "crusher" && l.box && l.phase === "down" && hit(me, l.box)) return this.kill();
      if (tr.kind === "shooter" && l.shot && hit(me, l.shot)) return this.kill();
    }
  }

  /* ---------------------------------------------------------------- */
  /* Drawing                                                          */
  /* ---------------------------------------------------------------- */

  draw(ctx: CanvasRenderingContext2D, c: Colors, ghost: Ghost | null) {
    ctx.fillStyle = c.bg;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Door (slides when it runs away).
    const e = exitBox(this.exit);
    const f = exitBox(this.exitFrom);
    const k = easeOut(this.exitAnim);
    const ex = f.x + (e.x - f.x) * k, ey = f.y + (e.y - f.y) * k;
    ctx.fillStyle = c.accent;
    roundRect(ctx, ex, ey, e.w, e.h, 6);
    ctx.fill();
    ctx.fillStyle = c.door;
    roundRect(ctx, ex + 4, ey + 4, e.w - 8, e.h - 4, 4);
    ctx.fill();
    ctx.fillStyle = c.accent;
    ctx.beginPath();
    ctx.arc(ex + e.w - 9, ey + e.h / 2 + 4, 2, 0, Math.PI * 2);
    ctx.fill();

    // Tiles.
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) {
        if (!this.base[y * COLS + x]) continue;
        let dy = 0;
        let gone = false;
        for (const l of this.live) {
          if (l.fired && l.trap.kind === "collapse" && inR(l.trap.tiles, x, y)) {
            if (l.t >= this.delay(l)) dy = l.drop ?? 0;
            else dy = Math.sin(l.t * 90) * 1.5; // shiver before it goes
          }
        }
        if (y * TILE + dy > HEIGHT) gone = true;
        const top = y === 0 || !this.base[(y - 1) * COLS + x];
        if (!gone) tile(ctx, x * TILE, y * TILE + dy, c, top || dy !== 0);
      }
    for (const l of this.live)
      if (l.fired && l.trap.kind === "appear") for (const [x, y] of cells(l.trap.tiles)) tile(ctx, x * TILE, y * TILE, c);
    for (const l of this.live) if (l.box) blockBox(ctx, l.box, c);

    // Spikes.
    for (const r of this.level.spikes ?? []) for (const [x, y] of cells(r)) spike(ctx, x, y, 1, c);
    for (const l of this.live)
      if (l.fired && l.trap.kind === "spikes") {
        const p = Math.min(1, Math.max(0, (l.t - this.delay(l)) / 0.06));
        if (p > 0) for (const [x, y] of cells(l.trap.tiles)) spike(ctx, x, y, p, c);
      }
    for (const l of this.live)
      if (l.trap.kind === "shooter" && l.shot) {
        ctx.fillStyle = c.danger;
        const s = l.shot;
        ctx.beginPath();
        if (l.trap.fromRight) {
          ctx.moveTo(s.x, s.y + s.h / 2);
          ctx.lineTo(s.x + s.w, s.y);
          ctx.lineTo(s.x + s.w, s.y + s.h);
        } else {
          ctx.moveTo(s.x + s.w, s.y + s.h / 2);
          ctx.lineTo(s.x, s.y);
          ctx.lineTo(s.x, s.y + s.h);
        }
        ctx.fill();
      }

    // The other racer: their own colour, name tag above, a little see-through where you overlap.
    if (ghost && !ghost.dead) {
      ctx.globalAlpha = 0.9;
      runner(ctx, ghost.x, ghost.y, ghost.facing, c.ghost, c.bg, this.time);
      ctx.globalAlpha = 1;
      tag(ctx, ghost.name, ghost.x + PW / 2, ghost.y - 8, c.ghost, c.me);
    }

    // Me.
    if (!this.dead) {
      runner(ctx, this.x, this.y, this.facing, c.me, c.bg, this.time, this.grounded && this.vx !== 0);
      if (ghost && !ghost.dead) tag(ctx, "You", this.x + PW / 2, this.y - 8, c.me, c.bg);
    }
    ctx.fillStyle = c.me;
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, p.life / 0.7);
      ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    ctx.globalAlpha = 1;
  }
}

export type Colors = { bg: string; block: string; blockEdge: string; accent: string; door: string; danger: string; me: string; ghost: string };

/** The game's own palette: sand-coloured open space inside dark gold rock. */
export const PALETTE: Colors = {
  bg: "#fdb757",
  block: "#9a6a05",
  blockEdge: "#9a6a05",
  accent: "#7a5304",
  door: "#cfcfcf",
  danger: "#3b2603",
  me: "#17110a",
  ghost: "#ffffff",
};
export type Ghost = { x: number; y: number; facing: 1 | -1; dead: boolean; name: string };

const inR = ([x0, y0, x1, y1]: R, x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const shrink = (b: Box, n: number): Box => ({ x: b.x + n, y: b.y + n, w: b.w - n * 2, h: b.h - n * 2 });
const spikeBox = (x: number, y: number): Box => ({ x: x * TILE + 4, y: y * TILE + TILE * 0.45, w: TILE - 8, h: TILE * 0.55 });
const easeOut = (t: number) => 1 - (1 - t) ** 3;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function tile(ctx: CanvasRenderingContext2D, x: number, y: number, c: Colors, top = true) {
  ctx.fillStyle = c.block;
  ctx.fillRect(x - 0.5, y - 0.5, TILE + 1, TILE + 1); // overlap a hair so no seams show between tiles
  if (top) {
    ctx.fillStyle = c.blockEdge;
    ctx.fillRect(x, y, TILE, 3);
  }
}

/** A small name pill above a runner. */
function tag(ctx: CanvasRenderingContext2D, text: string, cx: number, bottom: number, color: string, ink: string) {
  ctx.font = "700 10px Inter, system-ui, sans-serif";
  const w = Math.ceil(ctx.measureText(text).width) + 10;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, bottom - 14, w, 14, 7);
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cx, bottom - 6.5);
  ctx.textBaseline = "alphabetic";
}

function blockBox(ctx: CanvasRenderingContext2D, b: Box, c: Colors) {
  for (let y = b.y; y < b.y + b.h - 1; y += TILE) for (let x = b.x; x < b.x + b.w - 1; x += TILE) tile(ctx, x, y, c);
}

function spike(ctx: CanvasRenderingContext2D, x: number, y: number, p: number, c: Colors) {
  const h = TILE * 0.55 * p;
  const base = (y + 1) * TILE;
  ctx.fillStyle = c.danger;
  for (let i = 0; i < 2; i++) {
    const sx = x * TILE + 2 + i * 14;
    ctx.beginPath();
    ctx.moveTo(sx, base);
    ctx.lineTo(sx + 7, base - h);
    ctx.lineTo(sx + 14, base);
    ctx.fill();
  }
}

function runner(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  facing: 1 | -1,
  color: string,
  eye: string,
  t: number,
  running = false,
) {
  const bob = running ? Math.abs(Math.sin(t * 18)) * 2 : 0;
  ctx.fillStyle = color;
  roundRect(ctx, x, y - bob, PW, PH, 6);
  ctx.fill();
  // Eyes look where you're going.
  ctx.fillStyle = eye;
  const ex = x + PW / 2 + facing * 4;
  ctx.fillRect(ex - 4, y - bob + 8, 3, 6);
  ctx.fillRect(ex + 2, y - bob + 8, 3, 6);
}
