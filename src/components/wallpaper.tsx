"use client";

import { Camera } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { create } from "zustand";
import { api, onServerEvent } from "./chat-store";
import { Sheet } from "./room-sheets";
import type { Wallpaper } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Presets                                                             */
/* ------------------------------------------------------------------ */

/** Gradients and patterns. Kept mid-to-dark so the light chat bubbles stay readable. */
export const WALLPAPER_PRESETS: { id: string; label: string; css: string }[] = [
  { id: "dusk", label: "Dusk", css: "linear-gradient(165deg, #2b3a67 0%, #6a4c93 55%, #b0687f 100%)" },
  { id: "aurora", label: "Aurora", css: "linear-gradient(165deg, #0f3443 0%, #1f6f6b 55%, #3f9a7f 100%)" },
  { id: "ember", label: "Ember", css: "linear-gradient(165deg, #3a1c71 0%, #a2506a 60%, #d98a6a 100%)" },
  { id: "deep", label: "Deep sea", css: "linear-gradient(165deg, #141e30 0%, #1e3c72 50%, #2a5298 100%)" },
  { id: "moss", label: "Moss", css: "linear-gradient(165deg, #134e5e 0%, #3e7f68 60%, #71a875 100%)" },
  { id: "sand", label: "Sand", css: "linear-gradient(165deg, #5a4a36 0%, #8e7a5f 55%, #b39b72 100%)" },
  { id: "rosewood", label: "Rosewood", css: "linear-gradient(165deg, #3d1f2b 0%, #7a3b52 55%, #b46a7e 100%)" },
  { id: "graphite", label: "Graphite", css: "linear-gradient(165deg, #1b1c1f 0%, #2c2e33 55%, #44474e 100%)" },
  {
    id: "dots",
    label: "Dots",
    css: "radial-gradient(rgba(255,255,255,.13) 1.6px, transparent 1.8px) 0 0 / 18px 18px, linear-gradient(165deg, #2d3142, #3b3f58)",
  },
  {
    id: "grid",
    label: "Grid",
    css: "linear-gradient(rgba(255,255,255,.07) 1px, transparent 1px) 0 0 / 24px 24px, linear-gradient(90deg, rgba(255,255,255,.07) 1px, transparent 1px) 0 0 / 24px 24px, linear-gradient(165deg, #1f2a37, #2b3b4e)",
  },
  {
    id: "stripes",
    label: "Stripes",
    css: "repeating-linear-gradient(135deg, rgba(255,255,255,.06) 0 10px, transparent 10px 22px), linear-gradient(165deg, #3b2f4a, #4f3d5e)",
  },
  {
    id: "waves",
    label: "Waves",
    css: "radial-gradient(circle at 50% 100%, transparent 13px, rgba(255,255,255,.09) 14px 15.5px, transparent 16.5px) 0 0 / 32px 16px, linear-gradient(165deg, #1d3238, #2c4b52)",
  },
  {
    id: "checks",
    label: "Checks",
    css: "conic-gradient(rgba(255,255,255,.055) 25%, transparent 0 50%, rgba(255,255,255,.055) 0 75%, transparent 0) 0 0 / 30px 30px, linear-gradient(165deg, #2a2d34, #3a3e47)",
  },
  {
    id: "confetti",
    label: "Confetti",
    css: "radial-gradient(circle at 20% 30%, rgba(255,196,120,.35) 1.8px, transparent 2.2px) 0 0 / 46px 46px, radial-gradient(circle at 70% 60%, rgba(140,200,255,.35) 1.8px, transparent 2.2px) 0 0 / 46px 46px, radial-gradient(circle at 45% 85%, rgba(255,140,190,.3) 1.6px, transparent 2px) 0 0 / 46px 46px, linear-gradient(165deg, #241f2e, #322a40)",
  },
];

/* Softer, brighter pictures for chat themes. */
WALLPAPER_PRESETS.push(
  {
    id: "lilac",
    label: "Lilac",
    css: "radial-gradient(60% 50% at 25% 30%, #f5d0fe 0%, transparent 70%), radial-gradient(60% 60% at 80% 70%, #c4b5fd 0%, transparent 70%), linear-gradient(160deg, #e9d5ff, #a5b4fc 55%, #f0abfc)",
  },
  {
    id: "bloom",
    label: "Bloom",
    css: "radial-gradient(40% 35% at 75% 25%, #fecdd3 0%, transparent 70%), radial-gradient(45% 40% at 20% 80%, #f9a8d4 0%, transparent 70%), linear-gradient(165deg, #fbcfe8, #fda4af 60%, #fbbf24 130%)",
  },
  {
    id: "sunrise",
    label: "Sunrise",
    css: "radial-gradient(70% 50% at 30% 20%, #fde68a 0%, transparent 70%), radial-gradient(60% 60% at 80% 80%, #fb923c 0%, transparent 70%), linear-gradient(170deg, #fed7aa, #fdba74 50%, #f59e0b)",
  },
  {
    id: "coast",
    label: "Coast",
    css: "linear-gradient(180deg, #7dd3fc 0%, #bae6fd 38%, #5eead4 52%, #fecdd3 70%, #fda4af 100%)",
  },
  {
    id: "doodle",
    label: "Doodle",
    css: "radial-gradient(circle at 20% 30%, rgba(255,255,255,.07) 2px, transparent 2.5px) 0 0 / 28px 28px, radial-gradient(circle at 70% 70%, rgba(255,255,255,.05) 6px, transparent 6.5px) 0 0 / 56px 56px, repeating-linear-gradient(45deg, rgba(255,255,255,.03) 0 2px, transparent 2px 14px), #0f1112",
  },
  {
    id: "lines",
    label: "Lines",
    css: "linear-gradient(118deg, transparent 47%, rgba(255,255,255,.35) 47.3%, transparent 47.8%), linear-gradient(62deg, transparent 63%, rgba(255,255,255,.28) 63.3%, transparent 63.8%), linear-gradient(140deg, transparent 80%, rgba(255,255,255,.25) 80.3%, transparent 80.8%), linear-gradient(180deg, #1e6f98, #1d4f7a)",
  },
);

/** Chat themes: a wallpaper with a matching bubble color (both change). */
export const CHAT_THEMES: { id: string; label: string; wallpaper: Wallpaper; bubble: string }[] = [
  { id: "ocean", label: "Ocean", wallpaper: { kind: "preset", id: "lines" }, bubble: "#1e4e8c" },
  { id: "doodle", label: "Doodle", wallpaper: { kind: "preset", id: "doodle" }, bubble: "#1f7a4d" },
  { id: "night", label: "Night", wallpaper: { kind: "color", value: "#0a0a0b" }, bubble: "#1d4ed8" },
  { id: "graphite", label: "Graphite", wallpaper: { kind: "preset", id: "graphite" }, bubble: "#7c3aed" },
  { id: "lilac", label: "Lilac", wallpaper: { kind: "preset", id: "lilac", dim: 10 }, bubble: "#4338ca" },
  { id: "bloom", label: "Bloom", wallpaper: { kind: "preset", id: "bloom", dim: 10 }, bubble: "#9333ea" },
  { id: "sunrise", label: "Sunrise", wallpaper: { kind: "preset", id: "sunrise", dim: 10 }, bubble: "#c2410c" },
  { id: "coast", label: "Coast", wallpaper: { kind: "preset", id: "coast", dim: 10 }, bubble: "#0f766e" },
  { id: "aurora", label: "Aurora", wallpaper: { kind: "preset", id: "aurora" }, bubble: "#0e7490" },
  { id: "ember", label: "Ember", wallpaper: { kind: "preset", id: "ember" }, bubble: "#be123c" },
];

/** Colors for my bubbles. */
export const BUBBLE_COLORS = ["#1d4ed8", "#1e4e8c", "#0e7490", "#0f766e", "#1f7a4d", "#4d7c0f", "#a16207", "#c2410c", "#be123c", "#be185d", "#9333ea", "#4338ca", "#3f3f46"];

/** Style for a chat area wearing a theme: my bubbles take its color, theirs go dark grey. */
export function bubbleStyle(w: Wallpaper): React.CSSProperties | undefined {
  return w.bubble ? ({ "--color-ui-glass": w.bubble, "--color-ui-bubble": "#252528" } as React.CSSProperties) : undefined;
}

/** Same theme? (wallpaper and bubble) */
export function sameTheme(w: Wallpaper, t: { wallpaper: Wallpaper; bubble: string }) {
  return w.bubble === t.bubble && w.kind === t.wallpaper.kind && JSON.stringify({ ...w, dim: 0, bubble: 0 }) === JSON.stringify({ ...t.wallpaper, dim: 0, bubble: 0 });
}

export const WALLPAPER_COLORS = ["#1c1c1e", "#23395b", "#0f4c5c", "#2d4a3e", "#4a3b2a", "#5b2a3c", "#3d2f5b", "#6b4f3a"];

const THEME: Wallpaper = { kind: "theme" };

/* ------------------------------------------------------------------ */
/* State, synced across my devices                                     */
/* ------------------------------------------------------------------ */

export const useWallpapers = create<{ map: Record<string, Wallpaper>; loaded: boolean }>(() => ({ map: {}, loaded: false }));

export async function loadWallpapers() {
  const d = await api<{ wallpapers: Record<string, Wallpaper> }>("/api/wallpapers");
  useWallpapers.setState({ map: d.wallpapers, loaded: true });
}

/** chatId "" = my default for every chat. null = clear it (back to the default / theme). */
export async function saveWallpaper(chatId: string, wallpaper: Wallpaper | null) {
  const d = await api<{ wallpapers: Record<string, Wallpaper> }>("/api/wallpapers", {
    method: "PUT",
    body: JSON.stringify({ chatId, wallpaper }),
  });
  useWallpapers.setState({ map: d.wallpapers, loaded: true });
}

/** Keep wallpapers fresh (another device changed them, or we reconnected). Mount once. */
export function useWallpapersLive() {
  useEffect(() => {
    loadWallpapers().catch(() => {});
    return onServerEvent((e) => {
      if (e.type === "wallpapers") loadWallpapers().catch(() => {});
    });
  }, []);
}

/** What this chat shows: its own wallpaper, else my default, else the theme. */
export const useWallpaperFor = (chatId: string) => useWallpapers((s) => s.map[chatId] ?? s.map[""] ?? THEME);

const photoUrl = (id: string) => `/api/wallpapers/photo/${id}`;

export function background(w: Wallpaper): CSSProperties | null {
  switch (w.kind) {
    case "theme":
      return null;
    case "preset": {
      const p = WALLPAPER_PRESETS.find((x) => x.id === w.id);
      return p ? { background: p.css } : null;
    }
    case "color":
      return { background: w.value };
    case "photo":
      return { background: `#1c1c1e url(${photoUrl(w.id)}) center / cover no-repeat` };
  }
}

/** Sits behind a chat (its parent needs `relative isolate`). The theme wash shows through when kind is "theme". */
export function WallpaperLayer({ wallpaper, className = "" }: { wallpaper: Wallpaper; className?: string }) {
  const bg = background(wallpaper);
  const dim = wallpaper.dim ?? 0;
  if (!bg && !dim) return null;
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-0 -z-10 ${className}`}>
      {bg && <div className="absolute inset-0" style={bg} />}
      {dim > 0 && <div className="absolute inset-0 bg-black" style={{ opacity: dim / 100 }} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Picker                                                              */
/* ------------------------------------------------------------------ */

const same = (a: Wallpaper, b: Wallpaper) =>
  a.kind === b.kind &&
  (a.kind === "theme" ||
    (a.kind === "color" && b.kind === "color" && a.value === b.value) ||
    ((a.kind === "preset" || a.kind === "photo") && (b.kind === "preset" || b.kind === "photo") && a.id === b.id));

/** Resize a photo on the device to a JPEG small enough to upload quickly (≤ ~900 KB). */
async function shrink(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Couldn't open that photo"));
      i.src = url;
    });
    let side = 2000;
    for (let attempt = 0; attempt < 4; attempt++) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * scale));
      c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      for (const q of [0.85, 0.75, 0.65, 0.55]) {
        const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", q));
        if (blob && blob.size <= 900 * 1024) return blob;
      }
      side = Math.round(side * 0.7);
    }
    throw new Error("That photo is too big");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Choose a wallpaper for one chat, or (chatId "") the default for all chats. Only I see it. */
export function WallpaperSheet({ chatId, onClose }: { chatId: string; onClose: () => void }) {
  const map = useWallpapers((s) => s.map);
  const own = map[chatId];
  const current = own ?? (chatId ? map[""] : undefined) ?? THEME;
  const [pick, setPick] = useState<Wallpaper>(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const dim = pick.dim ?? 0;

  const choose = (w: Wallpaper) => {
    setError("");
    // A photo starts a little dimmed so messages stay readable; otherwise keep the dimming I chose.
    setPick({ ...w, dim: w.kind === "photo" && pick.kind !== "photo" ? Math.max(dim, 25) : dim } as Wallpaper);
  };

  const upload = async (file: File) => {
    setBusy(true);
    setError("");
    try {
      const blob = await shrink(file);
      const res = await fetch("/api/wallpapers/photo", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error ?? "Upload failed");
      choose({ kind: "photo", id: d.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save");
      setBusy(false);
    }
  };

  const tile = "relative aspect-[3/4] overflow-hidden rounded-2xl transition active:scale-95";
  const selected = (w: Wallpaper) => (same(pick, w) ? "ring-2 ring-white ring-offset-2 ring-offset-ui-base" : "ring-1 ring-white/15");

  return (
    <Sheet label={chatId ? "Chat wallpaper" : "Default wallpaper"} onClose={onClose}>
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-5">
        <p className="-mt-1 text-[12.5px] text-white/55">
          {chatId ? "Only for this chat. Only you see it." : "For every chat that doesn't have its own. Only you see it."}
        </p>

        {/* Preview */}
        <div className="gradient-chat relative isolate mx-auto mt-4 flex h-52 w-full max-w-[260px] flex-col justify-end gap-1.5 overflow-hidden rounded-[22px] p-3 ring-1 ring-white/10">
          <WallpaperLayer wallpaper={pick} />
          <span className="max-w-[75%] self-start rounded-[14px] bg-ui-bubble px-3 py-1.5 text-[12.5px] backdrop-blur-sm">Hey! How&apos;s it going?</span>
          <span className="max-w-[75%] self-end rounded-[14px] bg-ui-glass/80 px-3 py-1.5 text-[12.5px] backdrop-blur-sm">All good 😄</span>
        </div>

        <label className="mt-4 flex items-center gap-3 text-[12.5px] text-white/60">
          <span className="w-12 shrink-0">Dim</span>
          <input
            type="range"
            min={0}
            max={70}
            step={5}
            value={dim}
            onChange={(e) => setPick({ ...pick, dim: Number(e.target.value) } as Wallpaper)}
            className="h-1 flex-1 accent-white"
            aria-label="Dim wallpaper"
          />
          <span className="w-9 text-right tabular-nums">{dim}%</span>
        </label>

        <h3 className="mt-5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Wallpapers</h3>
        <div className="mt-2 grid grid-cols-4 gap-2.5">
          <button onClick={() => choose(THEME)} aria-label="Theme colors" className={`${tile} gradient-chat ${selected(THEME)}`}>
            <span className="absolute inset-x-0 bottom-1 text-center text-[10.5px] font-medium text-white/90">Theme</span>
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            aria-label="Use a photo"
            className={`${tile} grid place-items-center bg-white/[0.06] ${pick.kind === "photo" ? "ring-2 ring-white ring-offset-2 ring-offset-ui-base" : "ring-1 ring-white/15"}`}
            style={pick.kind === "photo" ? { background: `url(${photoUrl(pick.id)}) center / cover` } : undefined}
          >
            <span className="rounded-full bg-black/45 px-2 py-0.5 text-[10.5px] font-medium">{busy ? "Uploading…" : <><Camera className="mr-1 inline h-3 w-3 -translate-y-px" />Photo</>}</span>
          </button>
          {WALLPAPER_PRESETS.map((p) => {
            const w: Wallpaper = { kind: "preset", id: p.id };
            return <button key={p.id} onClick={() => choose(w)} aria-label={p.label} title={p.label} className={`${tile} ${selected(w)}`} style={{ background: p.css }} />;
          })}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />

        <h3 className="mt-5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/45">Solid colors</h3>
        <div className="mt-2 flex flex-wrap gap-2.5 pb-4">
          {WALLPAPER_COLORS.map((c) => {
            const w: Wallpaper = { kind: "color", value: c };
            return <button key={c} onClick={() => choose(w)} aria-label={`Color ${c}`} className={`h-10 w-10 rounded-full transition active:scale-90 ${selected(w)}`} style={{ background: c }} />;
          })}
        </div>
      </div>

      <div className="shrink-0 border-t border-white/[0.06] px-5 pb-[max(env(safe-area-inset-bottom),16px)] pt-3">
        {error && <p className="pb-2 text-center text-[13px] text-red-300">{error}</p>}
        <div className="flex gap-2">
          {chatId && own && (
            <button
              onClick={() => void run(() => saveWallpaper(chatId, null))}
              disabled={busy}
              className="h-12 flex-1 rounded-full bg-white/10 text-[13.5px] font-semibold disabled:opacity-40"
            >
              Use my default
            </button>
          )}
          <button
            onClick={() => void run(() => saveWallpaper(chatId, current.bubble ? ({ ...pick, bubble: current.bubble } as Wallpaper) : pick))}
            disabled={busy}
            className="h-12 flex-[2] rounded-full bg-white text-[15px] font-semibold text-black disabled:opacity-40"
          >
            Set wallpaper
          </button>
        </div>
      </div>
    </Sheet>
  );
}
