/**
 * End-to-end encryption (browser only; WebCrypto).
 *
 * Keys
 *   Each person has one ECDH P-256 key pair. All their devices hold the same private key:
 *   it's backed up on the server locked with their PIN (see backup/restore), so a new
 *   phone gets it back with the PIN. The server only ever sees the public key.
 *
 * Messages
 *   Every message gets a fresh random 256-bit key. The payload (text, file name, file key,
 *   quoted text) is sealed with AES-GCM under it, plus a short preview for notifications.
 *   That message key is then sealed for each member (me included) with an AES-GCM key derived
 *   (ECDH → HKDF) from the sender's and that member's key pair. Only members can open it,
 *   and opening it proves it came from the sender (only the two of them can derive that key).
 *
 * Files
 *   The bytes are sealed with their own random key before upload; that key travels inside
 *   the message payload. The server stores ciphertext and the type/size it needs for layout.
 *
 * Envelope (stored by the server as an opaque string; JSON):
 *   { v: 1, sp: sender public key, iv, ct, pv?: { i, c }, k: { [userId]: { i, k } } }
 */

const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;

/* ------------------------------------------------------------------ */
/* Bytes                                                               */
/* ------------------------------------------------------------------ */

export function b64(bytes: ArrayBuffer | Uint8Array): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const u = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

const random = (n: number) => crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));

/* ------------------------------------------------------------------ */
/* Key pairs                                                           */
/* ------------------------------------------------------------------ */

const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;

export type Identity = { userId: string; privateKey: CryptoKey; publicKey: string };

export async function newKeyPair() {
  const pair = (await subtle().generateKey(ECDH, true, ["deriveBits"])) as CryptoKeyPair;
  const publicKey = b64(await subtle().exportKey("raw", pair.publicKey));
  return { privateKey: pair.privateKey, publicKey };
}

const importPublic = (raw: string) => subtle().importKey("raw", unb64(raw), ECDH, false, []);

/** AES key shared by two people (same both ways), cached per (my key, their key). */
const pairCache = new Map<string, Promise<CryptoKey>>();
function pairKey(me: Identity, theirPublic: string) {
  const id = `${me.publicKey}|${theirPublic}`;
  let p = pairCache.get(id);
  if (!p) {
    p = (async () => {
      const bits = await subtle().deriveBits({ name: "ECDH", public: await importPublic(theirPublic) }, me.privateKey, 256);
      const hkdf = await subtle().importKey("raw", bits, "HKDF", false, ["deriveKey"]);
      // Order-independent context so both sides derive the same key.
      const [a, b] = [me.publicKey, theirPublic].sort();
      return subtle().deriveKey(
        { name: "HKDF", hash: "SHA-256", salt: enc.encode("dechat-e2e-v1"), info: enc.encode(`pair|${a}|${b}`) },
        hkdf,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
    })();
    pairCache.set(id, p);
    p.catch(() => pairCache.delete(id));
  }
  return p;
}

/* ------------------------------------------------------------------ */
/* AES-GCM helpers                                                     */
/* ------------------------------------------------------------------ */

async function aesKey(raw: Uint8Array<ArrayBuffer>, usages: KeyUsage[] = ["encrypt", "decrypt"]) {
  return subtle().importKey("raw", raw, "AES-GCM", false, usages);
}

async function seal(key: CryptoKey, data: Uint8Array<ArrayBuffer>) {
  const iv = random(12);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv }, key, data);
  return { i: b64(iv), c: b64(ct) };
}

async function open(key: CryptoKey, box: { i: string; c: string }) {
  return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: unb64(box.i) }, key, unb64(box.c)));
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

/** What's sealed inside a message. */
export type Payload = {
  /** Text or caption. */
  t: string;
  /** Attachment: real file name, key and IV of the encrypted bytes. */
  f?: { n: string; k: string; i: string };
  /** Text of the message being replied to (the server can't quote it any more). */
  q?: string;
};

export type Envelope = {
  v: 1;
  sp: string;
  iv: string;
  ct: string;
  pv?: { i: string; c: string };
  k: Record<string, { i: string; k: string }>;
};

/**
 * Seal a message for these people (their current public keys; include myself).
 * `preview` is a short text for notifications.
 */
export async function sealMessage(me: Identity, recipients: Record<string, string>, payload: Payload, preview: string): Promise<string> {
  const raw = random(32);
  const key = await aesKey(raw);
  const body = await seal(key, enc.encode(JSON.stringify(payload)));
  const pv = await seal(key, enc.encode(preview.slice(0, 120)));
  const k: Envelope["k"] = {};
  for (const [userId, pub] of Object.entries(recipients)) {
    const box = await seal(await pairKey(me, pub), raw);
    k[userId] = { i: box.i, k: box.c };
  }
  const env: Envelope = { v: 1, sp: me.publicKey, iv: body.i, ct: body.c, pv, k };
  return JSON.stringify(env);
}

export function parseEnvelope(s: string): Envelope | null {
  try {
    const e = JSON.parse(s);
    return e && e.v === 1 && typeof e.ct === "string" && e.k ? (e as Envelope) : null;
  } catch {
    return null;
  }
}

/**
 * Open a message sealed for me. `senderKeys` are the sender's known public keys (current
 * and older ones); the envelope must have been made with one of them.
 */
export async function openMessage(me: Identity, env: Envelope, senderKeys: string[]): Promise<Payload> {
  if (!senderKeys.includes(env.sp)) throw new Error("Unknown sender key");
  const mine = env.k[me.userId];
  if (!mine) throw new Error("Not sealed for me");
  const raw = await open(await pairKey(me, env.sp), { i: mine.i, c: mine.k });
  const key = await aesKey(raw);
  return JSON.parse(dec.decode(await open(key, { i: env.iv, c: env.ct }))) as Payload;
}

/* ------------------------------------------------------------------ */
/* Files                                                               */
/* ------------------------------------------------------------------ */

/** Encrypt file bytes with a fresh key. Returns the ciphertext and the key/IV to put in the message. */
export async function sealFile(file: Blob) {
  const raw = random(32);
  const iv = random(12);
  const key = await aesKey(raw);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv }, key, await file.arrayBuffer());
  return { blob: new Blob([ct], { type: "application/octet-stream" }), k: b64(raw), i: b64(iv) };
}

export async function openFile(data: ArrayBuffer, k: string, i: string, type: string) {
  const key = await aesKey(unb64(k), ["decrypt"]);
  const plain = await subtle().decrypt({ name: "AES-GCM", iv: unb64(i) }, key, data);
  return new Blob([plain], { type });
}

/* ------------------------------------------------------------------ */
/* PIN backup                                                          */
/* ------------------------------------------------------------------ */

export const PIN_ITERATIONS = 310_000;

/** PIN → backup key (locks the private key) + proof (shown to the server to release the backup). */
async function fromPin(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await subtle().importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await subtle().deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, 512));
  return { key: await aesKey(bits.slice(0, 32)), proof: b64(bits.slice(32)) };
}

/** Lock my private key with my PIN, for the server to keep. */
export async function makeBackup(privateKey: CryptoKey, pin: string) {
  const salt = random(16);
  const { key, proof } = await fromPin(pin, salt, PIN_ITERATIONS);
  const pkcs8 = new Uint8Array(await subtle().exportKey("pkcs8", privateKey));
  const box = await seal(key, pkcs8);
  return { salt: b64(salt), iterations: PIN_ITERATIONS, backup: box.c, backupIv: box.i, proof };
}

/** The proof for a PIN (to ask the server for the backup). */
export async function pinProof(pin: string, salt: string, iterations: number) {
  const { key, proof } = await fromPin(pin, unb64(salt), iterations);
  return { key, proof };
}

/** Unlock the backed-up private key. */
export async function openBackup(key: CryptoKey, backup: string, backupIv: string) {
  const pkcs8 = await open(key, { i: backupIv, c: backup });
  return subtle().importKey("pkcs8", pkcs8, ECDH, true, ["deriveBits"]);
}

/** The public key that goes with a private key (to check a restored backup). */
export async function publicOf(privateKey: CryptoKey) {
  const jwk = await subtle().exportKey("jwk", privateKey);
  delete jwk.d;
  jwk.key_ops = [];
  const pub = await subtle().importKey("jwk", jwk, ECDH, true, []);
  return b64(await subtle().exportKey("raw", pub));
}

/* ------------------------------------------------------------------ */
/* This device's key store (IndexedDB; the service worker reads it too) */
/* ------------------------------------------------------------------ */

const DB_NAME = "dechat-e2e";

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("keys");
      req.result.createObjectStore("files");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbDo<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).finally(() => db.close());
}

export async function loadIdentity(userId: string): Promise<Identity | null> {
  try {
    const v = (await idbDo("keys", "readonly", (s) => s.get("self"))) as Identity | undefined;
    return v && v.userId === userId ? v : null;
  } catch {
    return null;
  }
}

export async function saveIdentity(id: Identity) {
  await idbDo("keys", "readwrite", (s) => s.put(id, "self"));
}

export async function forgetIdentity() {
  await idbDo("keys", "readwrite", (s) => s.delete("self")).catch(() => {});
}

/** Remember a file's key (so "My files" can reuse it without its message). */
export async function rememberFileKey(fileId: string, f: { n: string; k: string; i: string }) {
  await idbDo("files", "readwrite", (s) => s.put(f, fileId)).catch(() => {});
}

export async function fileKey(fileId: string): Promise<{ n: string; k: string; i: string } | null> {
  try {
    return ((await idbDo("files", "readonly", (s) => s.get(fileId))) as { n: string; k: string; i: string } | undefined) ?? null;
  } catch {
    return null;
  }
}
