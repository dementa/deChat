"use client";

import { DELETED_TEXT } from "@/lib/types";
import { useEffect, useState } from "react";
import { create } from "zustand";
import {
  fileKey,
  forgetIdentity,
  loadIdentity,
  makeBackup,
  newKeyPair,
  openBackup,
  openFile,
  openMessage,
  parseEnvelope,
  pinProof,
  publicOf,
  rememberFileKey,
  saveIdentity,
  sealMessage,
  type Identity,
  type Payload,
} from "@/lib/e2e";
import type { FileMeta, Message } from "@/lib/types";

/**
 * End-to-end encryption on this device: the key state, PIN setup/unlock, the public-key
 * directory, and opening/sealing messages and files. See src/lib/e2e.ts for the scheme.
 *
 * status
 *   loading   checking
 *   setup     never set up: choose a PIN
 *   locked    set up, but this device doesn't have the key yet: enter the PIN
 *   ready     this device can read and send encrypted messages
 *   off       this browser can't do it (very old, or no IndexedDB)
 */
type Status = "loading" | "setup" | "locked" | "ready" | "off";

type SecureState = {
  status: Status;
  userId: string;
  /** Set up, but the PIN screen was put off for now on this device. */
  deferred: boolean;
};

export const useSecure = create<SecureState>(() => ({ status: "loading", userId: "", deferred: false }));

let identity: Identity | null = null;
export const myIdentity = () => identity;

type KeyState = { publicKey: string | null; backup: { salt: string; iterations: number } | null; lockedUntil: number | null };

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? `Request failed (${res.status})`), { status: res.status, body });
  return body as T;
}

/** Where this device stands. Call once signed in. */
export async function initSecure(userId: string) {
  useSecure.setState({ userId });
  if (typeof indexedDB === "undefined" || !globalThis.crypto?.subtle) return useSecure.setState({ status: "off" });
  try {
    const [server, local] = await Promise.all([json<KeyState>("/api/keys/me"), loadIdentity(userId)]);
    if (!server.publicKey) {
      identity = null;
      return useSecure.setState({ status: "setup" });
    }
    if (local && local.publicKey === server.publicKey) {
      identity = local;
      return useSecure.setState({ status: "ready" });
    }
    identity = null;
    useSecure.setState({ status: "locked" });
  } catch {
    // Offline: use what this device has.
    const local = await loadIdentity(userId);
    identity = local;
    useSecure.setState({ status: local ? "ready" : "loading" });
  }
}

function becomeReady(id: Identity) {
  identity = id;
  pairs.clear();
  directory.clear();
  useSecure.setState({ status: "ready", deferred: false });
  readyListeners.forEach((fn) => fn());
}

const readyListeners = new Set<() => void>();
/** Run when this device gets its key (to re-open messages that showed as locked). */
export function onSecureReady(fn: () => void) {
  readyListeners.add(fn);
  return () => void readyListeners.delete(fn);
}

/** First time: make my key pair and back it up with my PIN. `reset`: replace it (forgot PIN). */
export async function setupWithPin(pin: string, reset = false) {
  const { userId } = useSecure.getState();
  const pair = await newKeyPair();
  const backup = await makeBackup(pair.privateKey, pin);
  await json("/api/keys/me", { method: "PUT", body: JSON.stringify({ publicKey: pair.publicKey, ...backup, reset }) });
  const id: Identity = { userId, privateKey: pair.privateKey, publicKey: pair.publicKey };
  await saveIdentity(id);
  becomeReady(id);
}

/** New device: get my key back with my PIN. Throws with the server's message (wrong PIN, wait). */
export async function unlockWithPin(pin: string) {
  const { userId } = useSecure.getState();
  const state = await json<KeyState>("/api/keys/me");
  if (!state.backup || !state.publicKey) throw new Error("Nothing to restore");
  const { key, proof } = await pinProof(pin, state.backup.salt, state.backup.iterations);
  const { backup, backupIv } = await json<{ backup: string; backupIv: string }>("/api/keys/me/restore", {
    method: "POST",
    body: JSON.stringify({ proof }),
  });
  const privateKey = await openBackup(key, backup, backupIv);
  const publicKey = await publicOf(privateKey);
  if (publicKey !== state.publicKey) throw new Error("This backup doesn't match your current key");
  const id: Identity = { userId, privateKey, publicKey };
  await saveIdentity(id);
  becomeReady(id);
}

export async function changePin(oldPin: string, newPin: string) {
  if (!identity) throw new Error("Unlock first");
  const state = await json<KeyState>("/api/keys/me");
  if (!state.backup) throw new Error("Nothing to change");
  const { proof: oldProof } = await pinProof(oldPin, state.backup.salt, state.backup.iterations);
  const backup = await makeBackup(identity.privateKey, newPin);
  await json("/api/keys/me/pin", { method: "PUT", body: JSON.stringify({ oldProof, ...backup }) });
}

export const deferUnlock = () => useSecure.setState({ deferred: true });

export async function signOutKeys() {
  identity = null;
  await forgetIdentity();
}

/* ------------------------------------------------------------------ */
/* Public-key directory                                                */
/* ------------------------------------------------------------------ */

const directory = new Map<string, string[]>();
const pairs = new Map<string, true>();

/** Public keys (newest first) for these people; missing = they haven't set up encryption. */
/**
 * Lookups waiting for the next batch. Opening a chat decrypts hundreds of messages at once:
 * they all ask for keys in the same moment, and get them from one request (not one each).
 */
const inflight = new Map<string, Promise<void>>();
let batch: { ids: Set<string>; done: Promise<void> } | null = null;

function fetchKeys(ids: string[]): Promise<void> {
  if (!batch) {
    const ids = new Set<string>();
    const done = new Promise<void>((resolve) => setTimeout(resolve, 0)).then(async () => {
      batch = null;
      const list = [...ids];
      try {
        const { keys } = await json<{ keys: Record<string, string[]> }>(`/api/keys?ids=${list.join(",")}`);
        for (const id of list) directory.set(id, keys[id] ?? []);
      } finally {
        for (const id of list) inflight.delete(id);
      }
    });
    batch = { ids, done };
  }
  const b = batch;
  for (const id of ids) {
    b.ids.add(id);
    inflight.set(id, b.done);
  }
  return b.done;
}

export async function keysOf(userIds: string[]): Promise<Record<string, string[]>> {
  const unique = [...new Set(userIds)];
  const waiting = unique.filter((id) => !directory.has(id) && inflight.has(id)).map((id) => inflight.get(id)!);
  const want = unique.filter((id) => !directory.has(id) && !inflight.has(id));
  await Promise.all([...waiting, ...(want.length ? [fetchKeys(want)] : [])]);
  return Object.fromEntries(userIds.map((id) => [id, directory.get(id) ?? []]));
}

/** Someone's key changed: look it up again next time. */
export const forgetKeysOf = (userId: string) => directory.delete(userId);

/**
 * Who to seal a message for: every member's current key (me included), or null when
 * someone hasn't set up encryption yet (then the chat isn't encrypted yet).
 */
export async function sealTargets(memberIds: string[]): Promise<Record<string, string> | null> {
  if (!identity) return null;
  const keys = await keysOf(memberIds);
  const out: Record<string, string> = {};
  for (const id of memberIds) {
    const k = id === identity.userId ? identity.publicKey : keys[id]?.[0];
    if (!k) return null;
    out[id] = k;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

export async function seal(recipients: Record<string, string>, payload: Payload, preview: string) {
  if (!identity) throw new Error("Encryption isn't unlocked on this device");
  return sealMessage(identity, recipients, payload, preview);
}

const opened = new Map<string, Promise<Message>>();

/** A message as this device shows it: sealed ones opened (or marked locked). Others pass through. */
export function openOne(m: Message): Promise<Message> {
  if (!m.enc) return Promise.resolve(m);
  const cacheKey = `${m.id}|${m.enc.length}|${m.editedAt ?? 0}`;
  let p = opened.get(cacheKey);
  if (!p) {
    p = (async () => {
      const env = parseEnvelope(m.enc!);
      if (!env || !identity) return { ...m, enc: null, sealed: true, locked: true, text: "" };
      try {
        const keys = (await keysOf([m.senderId]))[m.senderId] ?? [];
        // A key we don't know yet (they just reset): look again once.
        if (!keys.includes(env.sp)) forgetKeysOf(m.senderId);
        const senderKeys = keys.includes(env.sp) ? keys : ((await keysOf([m.senderId]))[m.senderId] ?? []);
        const payload = await openMessage(identity, env, senderKeys);
        let file: FileMeta | null | undefined = m.file;
        if (file && payload.f) {
          file = { ...file, name: payload.f.n, e2e: { k: payload.f.k, i: payload.f.i } };
          void rememberFileKey(file.id, payload.f);
        }
        return {
          ...m,
          enc: null,
          sealed: true,
          text: payload.t,
          file,
          replyTo: m.replyTo ? { ...m.replyTo, text: m.replyTo.text === DELETED_TEXT ? DELETED_TEXT : (payload.q ?? m.replyTo.text) } : m.replyTo,
        };
      } catch {
        return { ...m, enc: null, sealed: true, locked: true, text: "" };
      }
    })();
    opened.set(cacheKey, p);
    // Locked results are retried after unlocking.
    void p.then((r) => r.locked && opened.delete(cacheKey));
  }
  return p;
}

export const openAll = (list: Message[]) => Promise.all(list.map(openOne));

/* ------------------------------------------------------------------ */
/* Files                                                               */
/* ------------------------------------------------------------------ */

/** A file's key: from its message, or remembered on this device (reusing from My files). */
export async function keyForFile(file: FileMeta) {
  if (file.e2e) return { ...file.e2e, n: file.name };
  const k = await fileKey(file.id);
  return k;
}

/** Decrypted object URLs, a few dozen at a time. */
const urls = new Map<string, Promise<string>>();
const URL_CACHE = 40;

/** A URL the browser can show/play for this file (decrypting it first when it's encrypted). */
export function fileUrl(file: FileMeta): Promise<string> {
  if (!file.encrypted) return Promise.resolve(`/api/files/${file.id}`);
  let p = urls.get(file.id);
  if (!p) {
    p = (async () => {
      const key = await keyForFile(file);
      if (!key) throw new Error("No key for this file");
      const res = await fetch(`/api/files/${file.id}?proxy`);
      if (!res.ok) throw new Error("File not found");
      return URL.createObjectURL(await openFile(await res.arrayBuffer(), key.k, key.i, file.type));
    })();
    urls.set(file.id, p);
    p.catch(() => urls.delete(file.id));
    if (urls.size > URL_CACHE) {
      const [oldest, oldP] = urls.entries().next().value!;
      urls.delete(oldest);
      void oldP.then((u) => URL.revokeObjectURL(u)).catch(() => {});
    }
  }
  return p;
}

/** Download a file under its real name (decrypting it first when needed). */
export async function downloadFile(file: FileMeta) {
  const a = document.createElement("a");
  a.href = file.encrypted ? await fileUrl(file) : `/api/files/${file.id}?download`;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** The decrypted bytes (view once: fetched whole, then never again). */
export async function fileBlob(file: FileMeta): Promise<Blob> {
  const res = await fetch(`/api/files/${file.id}?proxy`, { cache: "no-store" });
  if (!res.ok) throw Object.assign(new Error("File not found"), { status: res.status });
  if (!file.encrypted) return res.blob();
  const key = await keyForFile(file);
  if (!key) throw new Error("No key for this file");
  return openFile(await res.arrayBuffer(), key.k, key.i, file.type);
}

/** For <img>/<video>/<audio>: the file's URL (undefined while an encrypted one is being decrypted). */
export function useFileUrl(file: FileMeta, localUrl?: string, enabled = true): string | undefined {
  const plain = localUrl ?? (file.encrypted ? undefined : file.id ? `/api/files/${file.id}` : undefined);
  const [got, setGot] = useState<{ id: string; url: string } | null>(null);
  const k = file.e2e?.k;
  useEffect(() => {
    if (plain || !file.encrypted || !file.id || !enabled) return;
    let alive = true;
    fileUrl(file)
      .then((url) => alive && setGot({ id: file.id, url }))
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the file is identified by id (+ key)
  }, [plain, file.id, file.encrypted, k, enabled]);
  return plain ?? (got?.id === file.id ? got.url : undefined);
}

/**
 * Is this chat end-to-end encrypted for me right now? "on", or the ids of people who
 * haven't set up encryption yet (then messages there are still readable by the server).
 */
export function useChatSealing(memberIds: string[]): { on: boolean; waitingFor: string[] } | null {
  const status = useSecure((s) => s.status);
  const [result, setResult] = useState<{ key: string; on: boolean; waitingFor: string[] } | null>(null);
  const key = memberIds.join(",");
  useEffect(() => {
    if (status !== "ready" || !key) return;
    let alive = true;
    const ids = key.split(",");
    keysOf(ids)
      .then((keys) => {
        const waitingFor = ids.filter((id) => id !== identity?.userId && !keys[id]?.length);
        if (alive) setResult({ key, on: !waitingFor.length, waitingFor });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key, status]);
  return result?.key === key ? result : null;
}

/** True once the element has come near the screen (then stays true). */
export function useNearScreen<T extends Element>(): [React.RefCallback<T>, boolean] {
  // No IntersectionObserver (very old browser): treat everything as on screen.
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  const [el, setEl] = useState<T | null>(null);
  useEffect(() => {
    if (!el || near) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "400px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [el, near]);
  return [setEl, near];
}
