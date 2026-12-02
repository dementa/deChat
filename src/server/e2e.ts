import "server-only";
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR, db } from "./db";
import { hub } from "./realtime";

/**
 * End-to-end encryption, server side: a directory of public keys, and PIN-locked backups.
 * The server never sees a private key or a PIN. A backup (already locked with the PIN on
 * the phone) is locked again here with a server secret, and only handed back to someone
 * who proves the PIN, with a limit on wrong tries. So a copy of the database alone can't
 * be used to guess PINs. See src/lib/e2e.ts.
 */

export class KeyError extends Error {
  constructor(
    message: string,
    public status = 400,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function loadSecret() {
  const file = path.join(/*turbopackIgnore: true*/ DATA_DIR, "e2e-secret.bin");
  if (existsSync(/*turbopackIgnore: true*/ file)) return readFileSync(/*turbopackIgnore: true*/ file);
  const s = randomBytes(32);
  writeFileSync(/*turbopackIgnore: true*/ file, s, { mode: 0o600 });
  return s;
}
const g = globalThis as unknown as { __dechatE2eSecret?: Buffer };
const secret = () => (g.__dechatE2eSecret ??= loadSecret());

function sealAtRest(data: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secret(), iv);
  const ct = Buffer.concat([c.update(data, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}

function openAtRest(sealed: string) {
  const buf = Buffer.from(sealed, "base64");
  const d = createDecipheriv("aes-256-gcm", secret(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
}

const proofHash = (proof: string) => createHmac("sha256", secret()).update(`proof|${proof}`).digest("base64");

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const isB64 = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max && B64.test(v);

/** Public keys (newest first) for these people. */
export function publicKeys(userIds: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!userIds.length) return out;
  const rows = db
    .prepare(
      `SELECT user_id, public_key FROM e2e_keys WHERE user_id IN (SELECT value FROM json_each(?))
        ORDER BY created_at DESC`,
    )
    .all(JSON.stringify(userIds.slice(0, 200))) as { user_id: string; public_key: string }[];
  for (const r of rows) (out[r.user_id] ??= []).push(r.public_key);
  return out;
}

export const currentKey = (userId: string) =>
  (db.prepare("SELECT public_key FROM e2e_keys WHERE user_id = ? ORDER BY created_at DESC LIMIT 1").get(userId) as
    | { public_key: string }
    | undefined)?.public_key ?? null;

/** True when everyone in the chat has set up encryption (then messages must be sealed). */
export function allHaveKeys(userIds: string[]) {
  const n = (
    db
      .prepare("SELECT count(DISTINCT user_id) AS n FROM e2e_keys WHERE user_id IN (SELECT value FROM json_each(?))")
      .get(JSON.stringify(userIds)) as { n: number }
  ).n;
  return n === new Set(userIds).size;
}

export function myKeyState(userId: string) {
  const b = db.prepare("SELECT salt, iterations, locked_until FROM e2e_backups WHERE user_id = ?").get(userId) as
    | { salt: string; iterations: number; locked_until: number }
    | undefined;
  return {
    publicKey: currentKey(userId),
    backup: b ? { salt: b.salt, iterations: b.iterations } : null,
    lockedUntil: b && b.locked_until > Date.now() ? b.locked_until : null,
  };
}

type BackupBody = { salt: unknown; iterations: unknown; backup: unknown; backupIv: unknown; proof: unknown };

function checkBackup(b: BackupBody) {
  const iterations = Number(b.iterations);
  if (!isB64(b.salt, 64) || !Number.isInteger(iterations) || iterations < 100_000 || iterations > 5_000_000) throw new KeyError("Bad backup");
  if (!isB64(b.backup, 4096) || !isB64(b.backupIv, 32) || !isB64(b.proof, 128)) throw new KeyError("Bad backup");
  return { salt: b.salt, iterations, backup: b.backup, backupIv: b.backupIv, proof: b.proof };
}

function storeBackup(userId: string, b: ReturnType<typeof checkBackup>) {
  db.prepare(
    `INSERT INTO e2e_backups (user_id, salt, iterations, sealed, proof_hash, attempts, locked_until, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?)
     ON CONFLICT (user_id) DO UPDATE SET salt = excluded.salt, iterations = excluded.iterations, sealed = excluded.sealed,
       proof_hash = excluded.proof_hash, attempts = 0, locked_until = 0, updated_at = excluded.updated_at`,
  ).run(userId, b.salt, b.iterations, sealAtRest(JSON.stringify({ backup: b.backup, backupIv: b.backupIv })), proofHash(b.proof), Date.now());
}

/** People who share a chat with this user (to tell them a key changed). */
function contacts(userId: string) {
  return (
    db
      .prepare(
        `SELECT DISTINCT m2.user_id AS id FROM members m1 JOIN members m2 ON m2.conversation_id = m1.conversation_id
          WHERE m1.user_id = ?`,
      )
      .all(userId) as { id: string }[]
  ).map((r) => r.id);
}

/**
 * Set up (or, with reset, replace after a forgotten PIN) my key pair and its PIN backup.
 * Replacing means messages sealed for the old key can't be opened any more.
 */
export function setupKeys(userId: string, body: BackupBody & { publicKey: unknown; reset?: unknown }) {
  if (!isB64(body.publicKey, 200)) throw new KeyError("Bad public key");
  const b = checkBackup(body);
  const current = currentKey(userId);
  if (current && current !== body.publicKey && body.reset !== true) throw new KeyError("Encryption is already set up on another device", 409);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT INTO e2e_keys (user_id, public_key, created_at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET created_at = excluded.created_at").run(
      userId,
      body.publicKey,
      Date.now(),
    );
    storeBackup(userId, b);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  hub.publish(contacts(userId), { type: "keys", userId });
}

/** Wrong PINs: 5 free tries, then a growing wait (15 min, 1 h, 4 h, 24 h). */
function lockFor(attempts: number) {
  if (attempts < 5) return 0;
  return [15 * 60_000, 3600_000, 4 * 3600_000][attempts - 5] ?? 24 * 3600_000;
}

/** Hand back my locked backup if the PIN proof is right. */
export function restoreBackup(userId: string, proof: unknown) {
  const row = db.prepare("SELECT sealed, proof_hash, attempts, locked_until FROM e2e_backups WHERE user_id = ?").get(userId) as
    | { sealed: string; proof_hash: string; attempts: number; locked_until: number }
    | undefined;
  if (!row) throw new KeyError("No backup to restore", 404);
  if (row.locked_until > Date.now()) throw new KeyError("Too many wrong PINs. Try again later.", 429, { lockedUntil: row.locked_until });
  const ok =
    isB64(proof, 128) &&
    (() => {
      const a = Buffer.from(proofHash(proof));
      const b = Buffer.from(row.proof_hash);
      return a.length === b.length && timingSafeEqual(a, b);
    })();
  if (!ok) {
    const attempts = row.attempts + 1;
    const wait = lockFor(attempts);
    db.prepare("UPDATE e2e_backups SET attempts = ?, locked_until = ? WHERE user_id = ?").run(attempts, wait ? Date.now() + wait : 0, userId);
    throw new KeyError(wait ? "Wrong PIN. Too many tries: wait a while before trying again." : `Wrong PIN. ${5 - attempts} tries left before a wait.`, 403, {
      lockedUntil: wait ? Date.now() + wait : null,
    });
  }
  db.prepare("UPDATE e2e_backups SET attempts = 0, locked_until = 0 WHERE user_id = ?").run(userId);
  return JSON.parse(openAtRest(row.sealed)) as { backup: string; backupIv: string };
}

/** New PIN for the same key: needs the old PIN's proof. */
export function changePin(userId: string, oldProof: unknown, body: BackupBody) {
  restoreBackup(userId, oldProof); // checks (and rate-limits) the old PIN
  storeBackup(userId, checkBackup(body));
}

/** How big a sealed message may be (text up to the limit, base64 and per-member keys). */
export const ENVELOPE_MAX = 64 * 1024;

/** A sealed message must be for exactly the chat's members, made with the sender's current key. */
export function checkEnvelope(enc: unknown, senderId: string, members: string[]): string {
  if (typeof enc !== "string" || enc.length > ENVELOPE_MAX) throw new KeyError("Bad encrypted message");
  let e: { v?: unknown; sp?: unknown; iv?: unknown; ct?: unknown; k?: Record<string, unknown> };
  try {
    e = JSON.parse(enc);
  } catch {
    throw new KeyError("Bad encrypted message");
  }
  if (e.v !== 1 || typeof e.sp !== "string" || typeof e.ct !== "string" || !e.k || typeof e.k !== "object") throw new KeyError("Bad encrypted message");
  const sp = e.sp;
  if (!publicKeys([senderId])[senderId]?.includes(sp)) throw new KeyError("Your encryption key changed. Reload the app.", 409);
  const missing = members.filter((m) => !(m in e.k!));
  if (missing.length) throw new KeyError("Someone in this chat changed their encryption key. Try again.", 409, { code: "keys_changed" });
  return enc;
}
