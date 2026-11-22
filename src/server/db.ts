import "server-only";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

export const DATA_DIR = process.env.DECHAT_DATA_DIR ?? path.join(/*turbopackIgnore: true*/ process.cwd(), "data");

function open() {
  mkdirSync(/*turbopackIgnore: true*/ DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path.join(/*turbopackIgnore: true*/ DATA_DIR, "dechat.db"));
  db.exec(`
    PRAGMA busy_timeout = 5000; -- first, so every step below waits for other processes instead of failing
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id            TEXT PRIMARY KEY,
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name          TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at    INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id              TEXT PRIMARY KEY,
      dm_key          TEXT UNIQUE,
      created_at      INTEGER NOT NULL,
      last_message_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS members (
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_read_at    INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (conversation_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS members_user ON members(user_id);

    CREATE TABLE IF NOT EXISTS messages (
      id              TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text            TEXT NOT NULL,
      created_at      INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_conv_time ON messages(conversation_id, created_at);

    -- Circle (contacts): a request from requester to addressee, accepted or pending.
    CREATE TABLE IF NOT EXISTS circle (
      requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      addressee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status       TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
      created_at   INTEGER NOT NULL,
      PRIMARY KEY (requester_id, addressee_id)
    );
    CREATE INDEX IF NOT EXISTS circle_addressee ON circle(addressee_id);

    -- Uploaded attachments. Bytes live on disk at DATA_DIR/files/<id>.
    CREATE TABLE IF NOT EXISTS files (
      id              TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      uploader_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name            TEXT NOT NULL,
      type            TEXT NOT NULL,
      size            INTEGER NOT NULL,
      width           INTEGER,
      height          INTEGER,
      created_at      INTEGER NOT NULL
    );

    -- Devices that opted in to push notifications (one row per browser/install).
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint   TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      p256dh     TEXT NOT NULL,
      auth       TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS push_user ON push_subscriptions(user_id);
  `);
  // Migration: messages can carry one attachment.
  const cols = db.prepare("PRAGMA table_info(messages)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "file_id")) db.exec("ALTER TABLE messages ADD COLUMN file_id TEXT REFERENCES files(id)");
  // Migration: replies and edits.
  if (!cols.some((c) => c.name === "reply_to")) db.exec("ALTER TABLE messages ADD COLUMN reply_to TEXT");
  if (!cols.some((c) => c.name === "edited_at")) db.exec("ALTER TABLE messages ADD COLUMN edited_at INTEGER");
  // Migration: audio length and voice-note waveform (comma-separated 0–100 peaks).
  const fileCols = db.prepare("PRAGMA table_info(files)").all() as { name: string }[];
  if (!fileCols.some((c) => c.name === "duration")) db.exec("ALTER TABLE files ADD COLUMN duration REAL");
  if (!fileCols.some((c) => c.name === "waveform")) db.exec("ALTER TABLE files ADD COLUMN waveform TEXT");
  // Migration: profile photo version (ms timestamp of the last upload; null = no photo).
  const userCols = db.prepare("PRAGMA table_info(users)").all() as { name: string }[];
  if (!userCols.some((c) => c.name === "avatar")) db.exec("ALTER TABLE users ADD COLUMN avatar INTEGER");
  // Migration: email, and a phone number verified by SMS (the only one people can find you by).
  if (!userCols.some((c) => c.name === "email")) db.exec("ALTER TABLE users ADD COLUMN email TEXT");
  if (!userCols.some((c) => c.name === "phone")) db.exec("ALTER TABLE users ADD COLUMN phone TEXT");
  // Migration: group Duet rooms are conversations with a name and no dm_key.
  const convCols = db.prepare("PRAGMA table_info(conversations)").all() as { name: string }[];
  if (!convCols.some((c) => c.name === "name")) db.exec("ALTER TABLE conversations ADD COLUMN name TEXT");
  if (!convCols.some((c) => c.name === "created_by")) db.exec("ALTER TABLE conversations ADD COLUMN created_by TEXT");
  // Migration: "Continue with Google" (Google's stable account ID).
  if (!userCols.some((c) => c.name === "google_sub")) db.exec("ALTER TABLE users ADD COLUMN google_sub TEXT");
  db.exec(`
    CREATE INDEX IF NOT EXISTS messages_file ON messages(file_id) WHERE file_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS users_google ON users(google_sub) WHERE google_sub IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email COLLATE NOCASE) WHERE email IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS users_phone ON users(phone) WHERE phone IS NOT NULL;
    -- One SMS code per phone number per 24 hours; the code is valid for those 24 hours.
    CREATE TABLE IF NOT EXISTS phone_codes (
      phone      TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash  TEXT NOT NULL,
      sent_at    INTEGER NOT NULL,
      attempts   INTEGER NOT NULL DEFAULT 0,
      used_at    INTEGER
    );
    CREATE INDEX IF NOT EXISTS phone_codes_user ON phone_codes(user_id, sent_at);
  `);
  // Duet: songs/videos played in each chat, and the live Duet so a restart doesn't end it.
  db.exec(`
    CREATE TABLE IF NOT EXISTS duet_media (
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      file_id         TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      added_by        TEXT NOT NULL,
      at              INTEGER NOT NULL,
      PRIMARY KEY (conversation_id, file_id)
    );
    CREATE INDEX IF NOT EXISTS duet_media_file ON duet_media(file_id);
    CREATE TABLE IF NOT EXISTS duet_links (
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      video_id        TEXT NOT NULL,
      title           TEXT NOT NULL,
      duration        REAL,
      added_by        TEXT NOT NULL,
      at              INTEGER NOT NULL,
      PRIMARY KEY (conversation_id, video_id)
    );
    CREATE TABLE IF NOT EXISTS duet_state (
      conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
      data            TEXT NOT NULL
    );
  `);
  // Migration: Duets used to post a "🎧 Duet · <title>" message per song. Move them to duet_media.
  const PREFIX = "🎧 Duet · ";
  const old = db
    .prepare("SELECT id, conversation_id, sender_id, file_id, created_at FROM messages WHERE file_id IS NOT NULL AND text LIKE ?")
    .all(`${PREFIX}%`) as { id: string; conversation_id: string; sender_id: string; file_id: string; created_at: number }[];
  if (old.length) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const add = db.prepare(
        "INSERT INTO duet_media (conversation_id, file_id, added_by, at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET at = max(at, excluded.at)",
      );
      const del = db.prepare("DELETE FROM messages WHERE id = ?");
      for (const m of old) {
        add.run(m.conversation_id, m.file_id, m.sender_id, m.created_at);
        del.run(m.id);
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  // Stickers and GIFs: uploaded once, sendable in any chat. Bytes at DATA_DIR/stickers/<id>.
  db.exec(`
    CREATE TABLE IF NOT EXISTS stickers (
      id         TEXT PRIMARY KEY,
      owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind       TEXT NOT NULL CHECK (kind IN ('sticker', 'gif')),
      type       TEXT NOT NULL,
      size       INTEGER NOT NULL,
      width      INTEGER,
      height     INTEGER,
      created_at INTEGER NOT NULL
    );
    -- Each person's own collection (what they made, added or saved from a chat).
    CREATE TABLE IF NOT EXISTS my_stickers (
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sticker_id TEXT NOT NULL REFERENCES stickers(id) ON DELETE CASCADE,
      added_at   INTEGER NOT NULL,
      PRIMARY KEY (user_id, sticker_id)
    );
  `);
  // Migration: a message can be a sticker ("b:<name>" for the built-in pack, else a stickers.id).
  if (!cols.some((c) => c.name === "sticker")) db.exec("ALTER TABLE messages ADD COLUMN sticker TEXT");
  return db;
}

// One connection per process, surviving dev hot reloads.
const g = globalThis as unknown as { __dechatDb?: DatabaseSync };
export const db = (g.__dechatDb ??= open());

export function transaction<T>(fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
