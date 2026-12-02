/**
 * Reads an MP3's ID3v2 tag: title, artist, album and the embedded cover picture.
 * Only the tag at the start of the file is downloaded (streamed, then the request is cancelled).
 */

export type Tags = { title?: string; artist?: string; album?: string; cover?: Blob };

const MAX_TAG = 4 * 1024 * 1024;

const synchsafe = (b: Uint8Array, o: number) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

function text(b: Uint8Array, enc: number) {
  const label = enc === 0 ? "latin1" : enc === 1 ? "utf-16" : enc === 2 ? "utf-16be" : "utf-8";
  try {
    return new TextDecoder(label).decode(b).replace(/\0+$/g, "").split("\0")[0].trim();
  } catch {
    return "";
  }
}

/** Where a text in encoding `enc` ends (its null terminator), from `o`. */
function end(b: Uint8Array, o: number, enc: number) {
  if (enc === 1 || enc === 2) {
    for (let i = o; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i;
    return b.length;
  }
  const i = b.indexOf(0, o);
  return i < 0 ? b.length : i;
}

/** Download only the first `n` bytes of a URL. */
async function head(url: string, n: number, signal?: AbortSignal) {
  const res = await fetch(url, { signal, headers: { Range: `bytes=0-${n - 1}` } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.getReader();
  const out = new Uint8Array(n);
  let got = 0;
  while (got < n) {
    const { done, value } = await reader.read();
    if (done) break;
    const take = Math.min(value.length, n - got);
    out.set(value.subarray(0, take), got);
    got += take;
  }
  reader.cancel().catch(() => {});
  return out.subarray(0, got);
}

const ascii = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/** Boxes inside [from, to): { type, start of payload, end }. */
function boxes(b: Uint8Array, from: number, to: number) {
  const out: { type: string; body: number; end: number }[] = [];
  let o = from;
  while (o + 8 <= to) {
    let size = u32(b, o);
    let head = 8;
    if (size === 1 && o + 16 <= to) {
      size = u32(b, o + 12); // 64-bit size: tags never need the high half
      head = 16;
    } else if (size === 0) size = to - o;
    if (size < head) break;
    out.push({ type: ascii(b, o + 4), body: o + head, end: Math.min(o + size, to) });
    o += size;
  }
  return out;
}

/**
 * M4A / MP4 (iPhone, iTunes): moov › udta › meta › ilst holds ©nam, ©ART, ©alb and covr.
 * Read when moov comes before the audio (most files); otherwise we give up quietly.
 */
async function readMp4(url: string, first: Uint8Array, signal?: AbortSignal): Promise<Tags | null> {
  let b = first;
  const top = boxes(b, 0, b.length);
  const moovAt = (() => {
    let o = 0;
    for (const x of top) {
      if (x.type === "moov") return { start: o, size: x.end - o };
      if (x.type === "mdat") return null;
      o = x.end;
    }
    return null;
  })();
  if (!moovAt) return null;
  const need = moovAt.start + u32(b, moovAt.start);
  if (need > MAX_TAG) return null;
  if (b.length < need) b = await head(url, need, signal);
  const moov = boxes(b, 0, b.length).find((x) => x.type === "moov");
  if (!moov) return null;
  const udta = boxes(b, moov.body, moov.end).find((x) => x.type === "udta");
  const meta = udta && boxes(b, udta.body, udta.end).find((x) => x.type === "meta");
  if (!meta) return null;
  // "meta" is a full box (4 bytes of version/flags) in iTunes files; tolerate both.
  const metaKids = boxes(b, meta.body + 4, meta.end).some((x) => x.type === "ilst") ? boxes(b, meta.body + 4, meta.end) : boxes(b, meta.body, meta.end);
  const ilst = metaKids.find((x) => x.type === "ilst");
  if (!ilst) return null;
  const tags: Tags = {};
  const utf8 = new TextDecoder("utf-8");
  for (const item of boxes(b, ilst.body, ilst.end)) {
    const data = boxes(b, item.body, item.end).find((x) => x.type === "data");
    if (!data || data.end - data.body < 8) continue;
    const kind = u32(b, data.body) & 0xffffff;
    const payload = b.subarray(data.body + 8, data.end);
    if (item.type === "\u00a9nam") tags.title = utf8.decode(payload).trim();
    else if (item.type === "\u00a9ART") tags.artist = utf8.decode(payload).trim();
    else if (item.type === "\u00a9alb") tags.album = utf8.decode(payload).trim();
    else if (item.type === "covr" && !tags.cover && payload.length > 100)
      tags.cover = new Blob([payload.slice()], { type: kind === 14 ? "image/png" : "image/jpeg" });
  }
  return tags;
}

export async function readTags(url: string, signal?: AbortSignal): Promise<Tags | null> {
  let b = await head(url, 256 * 1024, signal);
  if (b.length >= 12 && ascii(b, 4) === "ftyp") return readMp4(url, b, signal);
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return null; // "ID3"
  const version = b[3];
  const size = synchsafe(b, 6) + 10;
  if (size > MAX_TAG) return null;
  if (b.length < size) b = await head(url, size, signal);
  const tags: Tags = {};
  let o = 10;
  // Extended header: skip it.
  if (b[5] & 0x40) o += version === 4 ? synchsafe(b, 10) : u32(b, 10) + 4;
  while (o + 10 <= Math.min(size, b.length)) {
    const id = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break; // padding
    const len = version === 4 ? synchsafe(b, o + 4) : u32(b, o + 4);
    const body = b.subarray(o + 10, o + 10 + len);
    o += 10 + len;
    if (!len || body.length < len) break;
    if (id === "TIT2") tags.title = text(body.subarray(1), body[0]);
    else if (id === "TPE1") tags.artist = text(body.subarray(1), body[0]);
    else if (id === "TALB") tags.album = text(body.subarray(1), body[0]);
    else if (id === "APIC" && !tags.cover) {
      const enc = body[0];
      const mimeEnd = body.indexOf(0, 1);
      const mime = new TextDecoder("latin1").decode(body.subarray(1, mimeEnd)) || "image/jpeg";
      let p = mimeEnd + 2; // picture type byte
      p = end(body, p, enc) + (enc === 1 || enc === 2 ? 2 : 1); // description
      const img = body.subarray(p);
      if (img.length > 100) tags.cover = new Blob([img.slice()], { type: mime.includes("/") ? mime : `image/${mime.toLowerCase()}` });
    }
  }
  return tags;
}
