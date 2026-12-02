/**
 * Song names come from file names, which are often messy:
 *   "Omah_Lay_-_Soso_1767861594797_060925.mp3", "Tyla - Water (Official Music Video).mp3",
 *   "Burna Boy - Last Last [Lyrics] tooxclusive.com.mp3"
 * Clean them into "Artist - Title" so they read well and can be looked up (covers, lyrics).
 */

const TAGS = "official|music\\s*video|video|audio|lyrics?|lyric\\s*video|visuali[sz]er|hd|hq|4k|mp3|explicit|clean|remaster(ed)?";

export function cleanSongName(raw: string): string {
  let s = raw
    .replace(/\.(mp3|m4a|aac|wav|ogg|opus|flac|mp4|webm)$/i, "")
    .replace(/[_]+/g, " ")
    // Website names stamped on downloads.
    .replace(/\b[\w-]+\.(com|net|org|ng|co|me|info|io)\b/gi, " ")
    // "(Official Music Video)", "[Lyrics]", "(Audio)"…
    .replace(new RegExp(`\\s*[(\\[{][^)\\]}]*\\b(${TAGS})\\b[^)\\]}]*[)\\]}]`, "gi"), " ")
    // Long numbers added by phones and downloaders (ids, timestamps): 5+ digits.
    .replace(/(^|\s)\d{5,}(?=\s|$)/g, " ")
    .trim()
    // …then the tag words left without brackets at the end.
    .replace(new RegExp(`(\\s+(${TAGS}))+\\s*$`, "i"), " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  // Dangling separators left behind.
  s = s.replace(/^[-–—\s]+|[-–—\s]+$/g, "").trim();
  return s || raw.trim();
}

/** "Artist - Title" → both; otherwise the whole thing is the title. */
export function splitSongName(raw: string): { artist: string; title: string } {
  const clean = cleanSongName(raw);
  const m = /^(.{1,60}?)\s+[-–—]\s+(.+)$/.exec(clean);
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: "", title: clean };
}
