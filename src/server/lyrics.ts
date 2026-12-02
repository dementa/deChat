import "server-only";
import { db } from "./db";

/**
 * Song lyrics from LRCLIB (lrclib.net: free, open, no key), time-synced where available.
 * Only the song's title/artist/length is sent. Answers (and "not found") are cached here,
 * so each song is looked up once.
 */

db.exec(`
  CREATE TABLE IF NOT EXISTS lyrics_cache (
    key  TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    at   INTEGER NOT NULL
  );
`);

export type Lyrics = { synced: { t: number; line: string }[] | null; plain: string | null; source: string | null };
const NONE: Lyrics = { synced: null, plain: null, source: null };
const API = "https://lrclib.net/api";
const HEADERS = { "User-Agent": "deChat lyrics client" };

/** "[01:02.34] line" → seconds + text. */
function parseLrc(lrc: string) {
  const out: { t: number; line: string }[] = [];
  for (const row of lrc.split(/\r?\n/)) {
    const stamps = [...row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const line = row.replace(/\[[^\]]*\]/g, "").trim();
    for (const s of stamps) out.push({ t: Number(s[1]) * 60 + Number(s[2]), line });
  }
  return out.sort((a, b) => a.t - b.t);
}

type Hit = { syncedLyrics?: string | null; plainLyrics?: string | null; trackName?: string; artistName?: string; duration?: number; instrumental?: boolean };

async function get(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(6000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`lrclib ${res.status}`);
  return res.json();
}

const shape = (h: Hit | null): Lyrics =>
  !h || h.instrumental
    ? NONE
    : {
        synced: h.syncedLyrics ? parseLrc(h.syncedLyrics) : null,
        plain: h.plainLyrics?.trim() || null,
        source: "LRCLIB",
      };

export async function findLyrics(title: string, artist: string, duration: number | null): Promise<Lyrics> {
  const t = title.trim().slice(0, 200);
  const a = artist.trim().slice(0, 200);
  if (!t) return NONE;
  const key = `${a.toLowerCase()}|${t.toLowerCase()}`;
  const hit = db.prepare("SELECT json, at FROM lyrics_cache WHERE key = ?").get(key) as { json: string; at: number } | undefined;
  // Found: keep for good. Not found: try again after a week (it may have been added).
  if (hit) {
    const cached = JSON.parse(hit.json) as Lyrics;
    if (cached.plain || cached.synced || Date.now() - hit.at < 7 * 86_400_000) return cached;
  }
  let found: Lyrics = NONE;
  if (a) {
    const q = new URLSearchParams({ track_name: t, artist_name: a, ...(duration ? { duration: String(Math.round(duration)) } : {}) });
    found = shape((await get(`${API}/get?${q}`)) as Hit | null);
  }
  if (!found.plain && !found.synced) {
    const list = ((await get(`${API}/search?${new URLSearchParams({ q: `${a} ${t}`.trim() })}`)) as Hit[] | null) ?? [];
    // Prefer one with timings and a matching length.
    const best =
      list.find((h) => h.syncedLyrics && (!duration || !h.duration || Math.abs(h.duration - duration) < 6)) ??
      list.find((h) => h.syncedLyrics || h.plainLyrics) ??
      null;
    found = shape(best);
  }
  db.prepare("INSERT OR REPLACE INTO lyrics_cache (key, json, at) VALUES (?, ?, ?)").run(key, JSON.stringify(found), Date.now());
  return found;
}
