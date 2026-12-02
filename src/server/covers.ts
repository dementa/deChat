import "server-only";
import { db } from "./db";
import { splitSongName } from "@/lib/song-title";

/**
 * Album covers for songs that don't carry their own, from Apple's public iTunes Search API
 * (no key). Only the artist and title are sent; the answer (or "none") is cached here.
 */

db.exec(`
  CREATE TABLE IF NOT EXISTS cover_cache (
    key  TEXT PRIMARY KEY,
    url  TEXT,
    album TEXT,
    at   INTEGER NOT NULL
  );
`);

type Hit = { artistName?: string; trackName?: string; collectionName?: string; artworkUrl100?: string };

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The cover image URL (600×600) for a song, or null. */
export async function findCover(title: string, artist: string): Promise<{ url: string; album: string | null } | null> {
  // Clean file-name leftovers ("Soso 1767861594797 060925", "(Official Video)") before searching.
  const split = splitSongName(artist ? `${artist} - ${title}` : title);
  const t = split.title.slice(0, 200);
  const a = split.artist.slice(0, 200);
  if (!t) return null;
  const key = `${norm(a)}|${norm(t)}`;
  const hit = db.prepare("SELECT url, album, at FROM cover_cache WHERE key = ?").get(key) as { url: string | null; album: string | null; at: number } | undefined;
  if (hit && (hit.url || Date.now() - hit.at < 7 * 86_400_000)) return hit.url ? { url: hit.url, album: hit.album } : null;

  const q = new URLSearchParams({ term: `${a} ${t}`.trim(), entity: "song", limit: "8" });
  const res = await fetch(`https://itunes.apple.com/search?${q}`, { signal: AbortSignal.timeout(6000), headers: { "User-Agent": "deChat cover lookup" } });
  if (!res.ok) throw new Error(`itunes ${res.status}`);
  const list = ((await res.json()) as { results?: Hit[] }).results ?? [];
  // The same song: title matches, and the artist too when we know it.
  const nt = norm(t);
  const na = norm(a);
  const words = (x: string) => norm(x).split(" ").filter(Boolean);
  const best =
    list.find((h) => norm(h.trackName ?? "").startsWith(nt) && (!na || norm(h.artistName ?? "").includes(na) || na.includes(norm(h.artistName ?? "")))) ??
    // No "Artist - Title" in the name ("Tyla Water"): the artist's and the song's words are all in it.
    (na
      ? null
      : list.find((h) => {
          const have = new Set(words(t));
          const need = [...words(h.trackName ?? ""), ...words(h.artistName ?? "")];
          return need.length > 0 && need.every((w) => have.has(w)) && words(h.trackName ?? "").length > 0;
        })) ??
    null;
  const url = best?.artworkUrl100?.replace(/\/\d+x\d+bb\./, "/600x600bb.") ?? null;
  const album = best?.collectionName ?? null;
  db.prepare("INSERT OR REPLACE INTO cover_cache (key, url, album, at) VALUES (?, ?, ?, ?)").run(key, url, album, Date.now());
  return url ? { url, album } : null;
}
