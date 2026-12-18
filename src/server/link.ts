import "server-only";
import dns from "node:dns/promises";
import net from "node:net";
import type { Song } from "./duet";

/**
 * Play any link in a Duet — not just YouTube.
 *
 * - A link that IS a media file (mp3/m4a/wav/ogg…, mp4/webm/mov/m3u8…) becomes an
 *   `audio`/`video` Song whose `fileId` is the URL itself; the clients stream it
 *   directly (perfect sync — the player owns the clock).
 * - Anything else we try to turn into an `embed` via oEmbed (Vimeo, SoundCloud,
 *   Dailymotion, TikTok, Twitch, …) — it plays in an embedded web view, but
 *   together-sync is best-effort because we can't drive a foreign player's clock.
 * - DRM / login-walled services (Netflix, Spotify, Disney+…) can't be embedded.
 *
 * Every outbound fetch here is to a URL the user pasted, so it goes through
 * {@link safeFetch}, which refuses private/loopback/link-local addresses (SSRF).
 */

const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|weba)(?:$|[?#])/i;
const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|ogv|m3u8|mpd|ts)(?:$|[?#])/i;

function ipIsPrivate(ip: string): boolean {
  let addr = ip.toLowerCase();
  // IPv4-mapped IPv6 (::ffff:1.2.3.4) → test the embedded v4.
  const mapped = addr.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) addr = mapped[1];
  if (net.isIPv4(addr)) {
    const [a, b] = addr.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 || // this-host, private, loopback, multicast/reserved
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) || // link-local
      (a === 100 && b >= 64 && b <= 127) // carrier-grade NAT
    );
  }
  // IPv6: loopback, unspecified, unique-local (fc00::/7), link-local (fe80::/10).
  return addr === "::1" || addr === "::" || addr.startsWith("fc") || addr.startsWith("fd") || addr.startsWith("fe8") || addr.startsWith("fe9") || addr.startsWith("fea") || addr.startsWith("feb");
}

async function assertPublicHost(host: string) {
  // A literal IP: check it directly. A hostname: it must resolve only to public IPs.
  if (net.isIP(host)) {
    if (ipIsPrivate(host)) throw new Error("blocked address");
    return;
  }
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => ipIsPrivate(a.address))) throw new Error("blocked address");
}

/** fetch() that refuses non-public hosts, caps time, and re-checks each redirect hop. */
async function safeFetch(url: string, opts: { method?: string; timeoutMs?: number; hops?: number } = {}): Promise<Response> {
  const { method = "GET", timeoutMs = 6000, hops = 3 } = opts;
  let current = url;
  for (let i = 0; i <= hops; i++) {
    const u = new URL(current);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("bad protocol");
    if (u.username || u.password) throw new Error("bad url");
    await assertPublicHost(u.hostname);
    const res = await fetch(current, {
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": "deChat/1.0 (+link preview)", accept: "*/*" },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location")!, current).toString();
      continue;
    }
    return res;
  }
  throw new Error("too many redirects");
}

const decodeEntities = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x2F;/gi, "/");

const absolute = (src: string) => (src.startsWith("//") ? `https:${src}` : src);

function titleFromUrl(u: URL): string {
  const last = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? "");
  const name = last.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[._+-]+/g, " ").trim();
  return (name || u.hostname.replace(/^www\./, "")).slice(0, 150);
}

/** Known oEmbed endpoints, so common sites don't need an HTML round-trip. */
const OEMBED_PROVIDERS: { re: RegExp; endpoint: (url: string) => string }[] = [
  { re: /(?:^|\.)vimeo\.com\//, endpoint: (u) => `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(u)}` },
  { re: /(?:^|\.)soundcloud\.com\//, endpoint: (u) => `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(u)}` },
  { re: /(?:^|\.)(?:dailymotion\.com|dai\.ly)\//, endpoint: (u) => `https://www.dailymotion.com/services/oembed?format=json&url=${encodeURIComponent(u)}` },
  { re: /(?:^|\.)tiktok\.com\//, endpoint: (u) => `https://www.tiktok.com/oembed?url=${encodeURIComponent(u)}` },
  { re: /(?:^|\.)(?:twitch\.tv)\//, endpoint: (u) => `https://api.twitch.tv/v5/oembed?url=${encodeURIComponent(u)}` },
  { re: /(?:^|\.)mixcloud\.com\//, endpoint: (u) => `https://app.mixcloud.com/oembed/?format=json&url=${encodeURIComponent(u)}` },
  { re: /(?:^|\.)(?:spotify\.com|open\.spotify\.com)\//, endpoint: (u) => `https://open.spotify.com/oembed?url=${encodeURIComponent(u)}` },
];

/** Find an embeddable iframe for a page: a known provider, else <link rel=…+oembed>. */
async function oembed(pageUrl: string): Promise<{ src: string; title: string } | null> {
  let endpoint = OEMBED_PROVIDERS.find((p) => p.re.test(pageUrl))?.endpoint(pageUrl);
  if (!endpoint) {
    try {
      const res = await safeFetch(pageUrl, { timeoutMs: 6000 });
      if (!res.ok) return null;
      const html = (await res.text()).slice(0, 300_000);
      const tag = html.match(/<link[^>]+application\/json\+oembed[^>]*>/i)?.[0];
      const href = tag?.match(/href=["']([^"']+)["']/i)?.[1];
      if (href) endpoint = decodeEntities(href);
    } catch {
      return null;
    }
  }
  if (!endpoint) return null;
  try {
    const res = await safeFetch(endpoint, { timeoutMs: 6000 });
    if (!res.ok) return null;
    const data = (await res.json()) as { html?: string; title?: string };
    const src = data.html?.match(/<iframe[^>]+src=["']([^"']+)["']/i)?.[1];
    if (!src) return null;
    return { src: decodeEntities(absolute(src)).slice(0, 1000), title: (data.title ?? new URL(pageUrl).hostname).slice(0, 150) };
  } catch {
    return null;
  }
}

/** Resolve a pasted (non-YouTube) link into a playable Song, or an error message. */
export async function linkSong(input: string): Promise<Song | { error: string }> {
  const raw = input.trim().slice(0, 1000);
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { error: "That doesn't look like a link" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { error: "Only web links (http/https) work" };
  const url = u.toString();

  // 1) A link that is itself a media file, by extension.
  if (AUDIO_EXT.test(u.pathname)) return { fileId: url, title: titleFromUrl(u), duration: null, kind: "audio" };
  if (VIDEO_EXT.test(u.pathname)) return { fileId: url, title: titleFromUrl(u), duration: null, kind: "video" };

  // 2) Ask the server (safely) what it is.
  try {
    const head = await safeFetch(url, { method: "HEAD", timeoutMs: 6000 });
    const ct = (head.headers.get("content-type") ?? "").toLowerCase();
    if (ct.startsWith("audio/")) return { fileId: url, title: titleFromUrl(u), duration: null, kind: "audio" };
    if (ct.startsWith("video/") || ct.includes("mpegurl") || ct.includes("dash+xml"))
      return { fileId: url, title: titleFromUrl(u), duration: null, kind: "video" };
  } catch {
    /* HEAD not allowed / blocked — fall through to oEmbed */
  }

  // 3) Anything embeddable (Vimeo, SoundCloud, …).
  const embed = await oembed(url);
  if (embed) return { fileId: embed.src, title: embed.title, duration: null, kind: "embed" };

  return { error: "Couldn't play that link. Try a direct media link, a YouTube link, or a site that allows embedding." };
}
