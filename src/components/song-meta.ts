"use client";

import { useEffect, useState } from "react";
import { readTags } from "@/lib/id3";
import { splitSongName } from "@/lib/song-title";
import type { DuetKind } from "@/lib/types";

/**
 * What to show for a song: title, artist and cover. Uploaded MP3s carry their own tags
 * and cover art (read once per session); otherwise "Artist - Title" names are split.
 */

export type SongMeta = { title: string; artist: string; album: string; cover: string | null; /** The cover's main colour (hue 0–360), to colour the card. */ tint: number | null };

/** The cover's dominant hue: average of its saturated pixels, from a tiny copy. */
async function tintOf(blob: Blob): Promise<number | null> {
  try {
    const bmp = await createImageBitmap(blob, { resizeWidth: 24, resizeHeight: 24 });
    const c = new OffscreenCanvas(24, 24);
    const g = c.getContext("2d");
    if (!g) return null;
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, 24, 24).data;
    let x = 0, y = 0, w = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255;
      const max = Math.max(r, gg, b), min = Math.min(r, gg, b);
      const sat = max - min;
      if (sat < 0.15 || max < 0.12) continue;
      let h = max === r ? ((gg - b) / sat) % 6 : max === gg ? (b - r) / sat + 2 : (r - gg) / sat + 4;
      h *= 60;
      const rad = (h * Math.PI) / 180;
      x += Math.cos(rad) * sat;
      y += Math.sin(rad) * sat;
      w += sat;
    }
    if (w < 3) return null;
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  } catch {
    return null;
  }
}

const cache = new Map<string, SongMeta | Promise<SongMeta>>();
const listeners = new Map<string, Set<() => void>>();

/** "The Weeknd - Save Your Tears (Official Audio).mp3" → artist + title. */
export const splitTitle = (raw: string): { title: string; artist: string } => splitSongName(raw);

/** null: there's no cover; "retry": couldn't ask right now (network, server restarting). */
async function lookupCover(title: string, artist: string): Promise<{ blob: Blob; album: string } | null | "retry"> {
  try {
    const res = await fetch(`/api/music/cover?${new URLSearchParams({ title, artist })}`);
    if (res.status === 404) return null;
    if (!res.ok) return "retry";
    return { blob: await res.blob(), album: decodeURIComponent(res.headers.get("x-album") ?? "") };
  } catch {
    return "retry";
  }
}

/** Answers that should be asked again later (a lookup that failed, not one that found nothing). */
const retryLater = new Set<string>();

/**
 * deChat's own covers, for songs that have none (not in the file, not found online).
 * Each song gets one picked from its id, so it looks random but never changes.
 */
const DEFAULT_COVERS = ["/music/cover-1.jpg", "/music/cover-2.jpg", "/music/cover-3.jpg", "/music/cover-4.jpg"];
const defaultTints = new Map<string, Promise<number | null>>();
function defaultCover(fileId: string) {
  let h = 0;
  for (const ch of fileId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return DEFAULT_COVERS[h % DEFAULT_COVERS.length];
}
async function withDefault(fileId: string, meta: SongMeta): Promise<SongMeta> {
  const url = defaultCover(fileId);
  let tint = defaultTints.get(url);
  if (!tint) {
    tint = fetch(url)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b ? tintOf(b) : null))
      .catch(() => null);
    defaultTints.set(url, tint);
  }
  return { ...meta, cover: url, tint: await tint };
}

/** Read at most 3 song files at a time, so opening a long list doesn't swamp the phone or server. */
let running = 0;
const waiting: (() => void)[] = [];
async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (running >= 3) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await job();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function load(fileId: string, kind: DuetKind, fallback: string): Promise<SongMeta> {
  const base = splitTitle(fallback);
  const plain: SongMeta = { ...base, album: "", cover: null, tint: null };
  if (kind !== "audio") return Promise.resolve(plain);
  return limited(() => readTags(`/api/files/${fileId}?proxy`))
    .then(
      (t) => t,
      () => "failed" as const,
    )
    .then(async (t) => {
      // Couldn't read the file just now (network, timeout): try again later rather than
      // assuming it has no cover of its own.
      if (t === "failed") {
        retryLater.add(fileId);
        return withDefault(fileId, plain);
      }
      const title = t?.title || base.title;
      const artist = t?.artist || base.artist;
      let cover = t?.cover ?? null;
      let album = t?.album || "";
      // No picture in the file: find the album cover online (by artist + title).
      if (!cover && title) {
        const found = await lookupCover(title, artist);
        if (found === "retry") retryLater.add(fileId);
        else if (found) ({ cover, album } = { cover: found.blob, album: album || found.album });
      }
      if (!cover) return withDefault(fileId, { title, artist, album, cover: null, tint: null });
      return {
        title,
        artist,
        album,
        cover: URL.createObjectURL(cover),
        tint: await tintOf(cover),
      };
    })
    .catch(() => withDefault(fileId, plain));
}

/** Look a song up, share the answer with everyone showing it, and ask again later if the lookup couldn't be reached. */
function fetchMeta(key: string, kind: DuetKind, fallbackTitle: string, attempt = 0) {
  const p = load(key.split("|")[0], kind, fallbackTitle).then((m) => {
    if (attempt > 0 || cache.get(key) === p || !cache.has(key)) cache.set(key, m);
    listeners.get(key)?.forEach((f) => f());
    if (retryLater.delete(key.split("|")[0]) && attempt < 4) setTimeout(() => fetchMeta(key, kind, fallbackTitle, attempt + 1), 15_000 * (attempt + 1));
    return m;
  });
  if (!cache.has(key)) cache.set(key, p);
}

export function useSongMeta(fileId: string | null | undefined, kind: DuetKind | undefined, fallbackTitle: string): SongMeta {
  // Keyed by file and its name too: the name is what the cover lookup searches for.
  const key = fileId ? `${fileId}|${fallbackTitle}` : "";
  const [, bump] = useState(0);
  useEffect(() => {
    if (!key || !kind) return;
    let set = listeners.get(key);
    if (!set) listeners.set(key, (set = new Set()));
    const fn = () => bump((n) => n + 1);
    set.add(fn);
    if (!cache.has(key)) fetchMeta(key, kind, fallbackTitle);
    return () => {
      set.delete(fn);
    };
  }, [key, kind, fallbackTitle]);
  const hit = key ? cache.get(key) : undefined;
  // A file without a title tag shows its name, never a blank line.
  if (hit && !(hit instanceof Promise)) return hit.title ? hit : { ...hit, ...splitTitle(fallbackTitle) };
  return { ...splitTitle(fallbackTitle), album: "", cover: null, tint: null };
}
