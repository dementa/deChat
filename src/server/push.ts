import "server-only";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import webpush from "web-push";
import { DATA_DIR, db } from "./db";

/**
 * Web Push. VAPID keys are created on first run and kept next to the database,
 * so subscriptions survive redeploys with no manual setup.
 */
function loadKeys() {
  const file = path.join(/*turbopackIgnore: true*/ DATA_DIR, "vapid.json");
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as { publicKey: string; privateKey: string };
  const keys = webpush.generateVAPIDKeys();
  writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  return keys;
}

const g = globalThis as unknown as { __dechatVapid?: { publicKey: string; privateKey: string } };
const keys = (g.__dechatVapid ??= loadKeys());
webpush.setVapidDetails(process.env.DECHAT_PUBLIC_URL ?? "https://chat.dementa.space", keys.publicKey, keys.privateKey);

export const vapidPublicKey = keys.publicKey;

export type PushPayload = {
  title: string;
  /** Shown as is, or when `e2e` can't be opened on the phone. */
  body: string;
  url: string;
  tag: string;
  badge?: number;
  /**
   * An end-to-end encrypted message: the phone opens the sealed preview with its own key
   * (public/sw.js) and shows "prefix + preview". The server can't read it.
   */
  e2e?: { sp: string; pv: { i: string; c: string }; k: { i: string; k: string }; prefix?: string };
};

type SubRow = { endpoint: string; p256dh: string; auth: string };

export function saveSubscription(userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  db.prepare(
    `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
  ).run(sub.endpoint, userId, sub.keys.p256dh, sub.keys.auth, Date.now());
}

export function removeSubscription(userId: string, endpoint: string) {
  db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").run(endpoint, userId);
}

/** Total unread messages for the app-icon badge. */
function unreadTotal(userId: string) {
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM members me JOIN messages m ON m.conversation_id = me.conversation_id
          WHERE me.user_id = ? AND m.sender_id != ? AND m.created_at > me.last_read_at`,
      )
      .get(userId, userId) as { n: number }
  ).n;
}

/** Fire-and-forget push to every device of these users. Dead subscriptions are cleaned up. */
export function pushTo(userIds: string[], build: (userId: string) => PushPayload) {
  for (const userId of userIds) {
    const subs = db.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?").all(userId) as SubRow[];
    if (!subs.length) continue;
    const payload = JSON.stringify({ ...build(userId), badge: unreadTotal(userId) });
    for (const s of subs) {
      webpush
        .sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86_400, urgency: "high" })
        .catch((err: { statusCode?: number; body?: string; message?: string }) => {
          const host = new URL(s.endpoint).host;
          if (err.statusCode === 404 || err.statusCode === 410) {
            db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(s.endpoint);
            console.warn(`[push] ${host} subscription expired (${err.statusCode}); removed`);
          } else {
            console.warn(`[push] ${host} failed: ${err.statusCode ?? ""} ${(err.body || err.message || "").slice(0, 200)}`);
          }
        });
    }
  }
}
