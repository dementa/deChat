"use client";

/**
 * YouTube's embedded player, wrapped to look like an <audio>/<video> element so the
 * Duet sync engine can drive it the same way (currentTime, play(), pause events…).
 *
 * The player is an iframe, and moving an iframe in the page reloads it. So it lives
 * in one fixed-position box that is laid over the Duet page's screen while that page
 * is open, and floats as a small window over the rest of the app otherwise.
 */

type YTPlayer = {
  cueVideoById(id: string, start?: number): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
};
type YTNamespace = {
  Player: new (
    el: HTMLElement,
    opts: {
      width: string;
      height: string;
      videoId?: string;
      playerVars: Record<string, string | number>;
      events: {
        onReady: () => void;
        onStateChange: (e: { data: number }) => void;
        onError: (e: { data: number }) => void;
      };
    },
  ) => YTPlayer;
};
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const S = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };

let api: Promise<YTNamespace> | null = null;
function loadApi() {
  api ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT!);
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.async = true;
    s.onerror = () => {
      api = null;
      reject(new Error("YouTube didn't load"));
    };
    document.head.appendChild(s);
  });
  return api;
}

/** Why a video won't play, from YouTube's error codes. */
const ERRORS: Record<number, string> = {
  2: "That YouTube link isn't valid",
  5: "This video can't play here",
  100: "This video was removed or is private",
  101: "The owner doesn't allow playing this video outside YouTube",
  150: "The owner doesn't allow playing this video outside YouTube",
};

export class YtMedia extends EventTarget {
  /** YouTube only plays at fixed speeds, so drift is fixed by seeking, not by speeding up. */
  readonly nudge = false;
  readonly seeking = false;
  playbackRate = 1;
  error: string | null = null;

  private player: YTPlayer | null = null;
  private ready = false;
  private videoId = "";
  private state = S.UNSTARTED;
  private pendingSeek: number | null = null;
  private wantPlay = false;
  private box: HTMLDivElement;
  private mount: HTMLDivElement;
  readonly cover: HTMLDivElement;

  constructor() {
    super();
    this.box = document.createElement("div");
    this.box.style.cssText =
      "position:fixed;z-index:45;overflow:hidden;background:#000;border-radius:18px;left:-9999px;top:0;width:320px;height:180px;";
    this.mount = document.createElement("div");
    this.box.appendChild(this.mount);
    // In the small floating window, a cover over the video takes drags (move it) and taps (open the Duet).
    this.cover = document.createElement("div");
    this.cover.style.cssText = "position:absolute;inset:0;display:none;cursor:grab;touch-action:none;";
    this.box.appendChild(this.cover);
    dragFloating(this.cover);
    document.body.appendChild(this.box);
  }

  /**
   * Load YouTube's player with this video ahead of time (off-screen), so a later tap can
   * start it right away. (A player made without a video stays blank and never loads.)
   */
  warm(videoId: string) {
    if (!this.player) this.create(videoId);
    else if (this.ready && !this.videoId) this.player.cueVideoById(videoId);
  }

  get element() {
    return this.box;
  }

  get src() {
    return this.videoId ? `yt:${this.videoId}` : "";
  }
  set src(value: string) {
    const id = value.startsWith("yt:") ? value.slice(3) : "";
    if (id === this.videoId) return;
    this.videoId = id;
    this.error = null;
    this.state = S.UNSTARTED;
    this.pendingSeek = null;
    if (!id) {
      this.player?.stopVideo();
      return;
    }
    if (this.player && this.ready) this.player.cueVideoById(id);
    else this.create(); // (or picked up in onReady if the player is still loading)
  }

  get currentTime() {
    if (this.pendingSeek != null) return this.pendingSeek;
    return this.ready && this.videoId ? this.player!.getCurrentTime() || 0 : 0;
  }
  set currentTime(seconds: number) {
    if (this.ready && (this.state === S.PLAYING || this.state === S.PAUSED || this.state === S.BUFFERING)) {
      this.player!.seekTo(seconds, true);
      queueMicrotask(() => this.fire("seeked"));
    } else this.pendingSeek = seconds; // applied when it starts playing
  }

  get duration() {
    const d = this.ready && this.videoId ? this.player!.getDuration() : 0;
    return d > 0 ? d : NaN;
  }
  get paused() {
    return this.state !== S.PLAYING && this.state !== S.BUFFERING;
  }
  get ended() {
    return this.state === S.ENDED;
  }
  get readyState() {
    if (!this.ready || !this.videoId || this.error) return 0;
    if (this.state === S.BUFFERING) return 2;
    if (this.state === S.UNSTARTED || this.state === S.CUED) return 1;
    return 4;
  }

  /** Resolves once YouTube is actually playing; rejects if the phone wants a tap on the video first. */
  play(): Promise<void> {
    this.wantPlay = true;
    if (!this.ready) return new Promise((resolve, reject) => this.waitForPlaying(resolve, reject, 6000));
    this.startPlaying();
    return new Promise((resolve, reject) => this.waitForPlaying(resolve, reject, 2500));
  }

  pause() {
    this.wantPlay = false;
    if (this.ready && !this.paused) this.player!.pauseVideo();
  }

  removeAttribute(name: string) {
    if (name === "src") {
      this.wantPlay = false;
      this.src = "";
    }
  }
  load() {}

  private startPlaying() {
    if (this.pendingSeek != null && this.state !== S.PLAYING) {
      this.player!.seekTo(this.pendingSeek, true);
      this.pendingSeek = null;
    }
    this.player!.playVideo();
  }

  private waitForPlaying(resolve: () => void, reject: (e: Error) => void, ms: number) {
    if (this.state === S.PLAYING) return resolve();
    const done = () => {
      clearTimeout(t);
      this.removeEventListener("playing", done);
      resolve();
    };
    const t = setTimeout(() => {
      this.removeEventListener("playing", done);
      if (this.state === S.BUFFERING) resolve();
      else reject(new Error("Tap the video to start"));
    }, ms);
    this.addEventListener("playing", done);
  }

  private fire(type: string) {
    this.dispatchEvent(new Event(type));
  }

  private create(preload?: string) {
    if (this.player) return;
    const first = this.videoId || preload;
    if (!first) return;
    loadApi()
      .then((YT) => {
        if (this.player) return;
        const startedWith = this.videoId || preload || "";
        this.player = new YT.Player(this.mount, {
          width: "100%",
          height: "100%",
          videoId: startedWith,
          playerVars: {
            playsinline: 1,
            controls: 0,
            disablekb: 1,
            rel: 0,
            iv_load_policy: 3,
            fs: 0,
            origin: location.origin,
          },
          events: {
            onReady: () => {
              this.ready = true;
              // A video picked while the player was still loading.
              if (this.videoId && this.videoId !== startedWith) this.player!.cueVideoById(this.videoId);
              this.fire("loadedmetadata");
              if (this.wantPlay) this.startPlaying();
            },
            onStateChange: ({ data }) => {
              const was = this.state;
              this.state = data;
              if (data === S.CUED) this.fire("loadedmetadata");
              if (data === S.PLAYING) {
                if (this.pendingSeek != null) {
                  this.player!.seekTo(this.pendingSeek, true);
                  this.pendingSeek = null;
                }
                if (was !== S.BUFFERING) this.fire("play");
                this.fire("playing");
              } else if (data === S.BUFFERING) {
                if (was !== S.PLAYING) this.fire("play");
                this.fire("waiting");
              } else if (data === S.PAUSED) this.fire("pause");
              else if (data === S.ENDED) {
                this.fire("pause");
                this.fire("ended");
              }
            },
            onError: ({ data }) => {
              this.error = ERRORS[data] ?? "This video can't play here";
              this.fire("error");
            },
          },
        });
        const iframe = this.box.querySelector("iframe");
        if (iframe) {
          iframe.style.cssText = "width:100%;height:100%;border:0;";
          iframe.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture");
        }
      })
      .catch(() => {
        this.error = "YouTube didn't load. Check your connection.";
        this.fire("error");
      });
  }
}

let yt: YtMedia | null = null;
export const getYt = () => (yt ??= new YtMedia());

/* ------------------------------------------------------------------ */
/* Where the player box sits: over the Duet page's screen, floating     */
/* as a small window elsewhere, or off-screen when no YouTube is on.    */
/* ------------------------------------------------------------------ */

let screen: HTMLElement | null = null;
let visible = false;
let frame = 0;
let last = "";

export function setYtScreen(el: HTMLElement | null) {
  screen = el;
  place();
}

export function setYtVisible(on: boolean) {
  visible = on;
  place();
}

function place() {
  if (!yt) return;
  cancelAnimationFrame(frame);
  const box = yt.element;
  let css: string;
  if (!visible) {
    css = "left:-9999px;top:0;width:320px;height:180px;clip-path:none;box-shadow:none;";
  } else if (screen?.isConnected) {
    // Follow the screen as the page scrolls, clipped to the scrolling area.
    const r = screen.getBoundingClientRect();
    const scroller = screen.closest(".overflow-y-auto")?.getBoundingClientRect();
    const top = scroller ? Math.max(0, scroller.top - r.top) : 0;
    const bottom = scroller ? Math.max(0, r.bottom - scroller.bottom) : 0;
    css = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;clip-path:inset(${top}px 0 ${bottom}px 0 round 18px);box-shadow:none;`;
  } else {
    // A small window near the top (under the chat header, clear of the newest messages and
    // the message box), so you can keep watching while you chat. Drag it anywhere.
    const { left, top, w, h } = floatingRect();
    css = `left:${left}px;top:${top}px;width:${w}px;height:${h}px;clip-path:none;box-shadow:0 10px 30px rgba(0,0,0,.45);`;
  }
  yt.cover.style.display = visible && !screen?.isConnected ? "block" : "none";
  if (css !== last) {
    last = css;
    box.style.cssText = `position:fixed;z-index:45;overflow:hidden;background:#000;border-radius:${screen?.isConnected && visible ? 18 : 14}px;${css}`;
  }
  if (visible) frame = requestAnimationFrame(place);
}

/* ------------------------------------------------------------------ */
/* The floating window: where it sits, dragging it, tapping it          */
/* ------------------------------------------------------------------ */

/** Where the user dragged it (distance from the right edge / top), if they did. */
let dragged: { right: number; top: number } | null = null;

function floatingRect() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.round(Math.min(vw >= 1024 ? 300 : 220, vw * 0.5));
  const h = Math.round(w * 0.5625);
  // Default: top-right, just under the chat header (and its Duet line).
  const want = dragged ?? { right: 12, top: vw >= 1024 ? 96 : 128 };
  const right = Math.max(8, Math.min(want.right, vw - w - 8));
  const top = Math.max(8, Math.min(want.top, vh - h - 8));
  return { left: vw - w - right, top, w, h };
}

function dragFloating(cover: HTMLDivElement) {
  let start: { x: number; y: number; right: number; top: number; moved: boolean } | null = null;
  cover.addEventListener("pointerdown", (e) => {
    const r = floatingRect();
    start = { x: e.clientX, y: e.clientY, right: window.innerWidth - r.left - r.w, top: r.top, moved: false };
    cover.setPointerCapture(e.pointerId);
    cover.style.cursor = "grabbing";
  });
  cover.addEventListener("pointermove", (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 6) return;
    start.moved = true;
    dragged = { right: start.right - dx, top: start.top + dy };
    place();
  });
  const end = () => {
    cover.style.cursor = "grab";
    // A tap (no drag): open the Duet page with the big picture and controls.
    if (start && !start.moved) window.dispatchEvent(new Event("dechat:open-duet"));
    start = null;
  };
  cover.addEventListener("pointerup", end);
  cover.addEventListener("pointercancel", () => {
    start = null;
  });
}
