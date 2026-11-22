import "server-only";
import { execFile } from "node:child_process";
import { open, rename, rm, stat } from "node:fs/promises";

/**
 * Fragmented MP4s (what YouTube downloaders, screen recorders and Safari's recorder make)
 * often never start in Chrome when streamed: it sits loading forever. Re-packaging them
 * as a normal MP4 with the index up front (no re-encoding, same picture and sound, takes
 * seconds) fixes that. Needs ffmpeg on the server; without it uploads are kept as they are.
 */

const MP4 = /^(video\/(mp4|quicktime)|audio\/(mp4|x-m4a|m4a|aac))$/;

/** Does this MP4 keep its frames in fragments ("moof" boxes)? Reads only box headers. */
async function isFragmented(file: string) {
  const fh = await open(/*turbopackIgnore: true*/ file);
  try {
    const { size } = await fh.stat();
    const head = Buffer.alloc(16);
    for (let at = 0, n = 0; at + 8 <= size && n < 64; n++) {
      await fh.read(head, 0, 16, at);
      let len = head.readUInt32BE(0);
      const type = head.toString("latin1", 4, 8);
      if (type === "moof" || type === "sidx" || type === "mvex") return true;
      if (len === 1) len = Number(head.readBigUInt64BE(8));
      if (len === 0) break; // runs to the end of the file
      if (len < 8) return false; // not an MP4 we understand
      at += len;
    }
    return false;
  } finally {
    await fh.close();
  }
}

const run = (args: string[], timeout: number) =>
  new Promise<void>((resolve, reject) =>
    execFile("ffmpeg", args, { timeout, maxBuffer: 1024 * 1024 }, (err) => (err ? reject(err) : resolve())),
  );

let ffmpeg: Promise<boolean> | null = null;
const hasFfmpeg = () =>
  (ffmpeg ??= run(["-version"], 10_000).then(
    () => true,
    () => {
      console.warn("[media] ffmpeg isn't installed: fragmented MP4 uploads are kept as they are (may not play in Chrome)");
      return false;
    },
  ));

/**
 * Make an uploaded MP4 streamable, in place. Returns the new size when the file was
 * re-packaged, or null when nothing needed doing (or it couldn't be done).
 */
export async function makeStreamable(file: string, type: string): Promise<number | null> {
  if (!MP4.test(type)) return null;
  if (!(await isFragmented(file).catch(() => false))) return null;
  if (!(await hasFfmpeg())) return null;
  const out = `${file}.std`;
  try {
    await run(
      ["-v", "error", "-y", "-i", file, "-map", "0:v?", "-map", "0:a?", "-c", "copy", "-movflags", "+faststart", "-f", "mp4", out],
      10 * 60_000,
    );
    const { size } = await stat(/*turbopackIgnore: true*/ out);
    if (!size) throw new Error("empty output");
    await rename(/*turbopackIgnore: true*/ out, file);
    return size;
  } catch (err) {
    console.error(`[media] couldn't re-package ${file}, keeping the original:`, err);
    await rm(/*turbopackIgnore: true*/ out, { force: true });
    return null;
  }
}
