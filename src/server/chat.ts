import "server-only";
import { randomUUID } from "node:crypto";
import { db, transaction } from "./db";
import { parseWaveform } from "./files";
import { builtinSticker, DELETE_WINDOW_MS, EDIT_WINDOW_MS, NOTE_PREFIX, type ConversationSummary, type FileMeta, type Message, type ReplyQuote, type Sticker, type User } from "@/lib/types";

const SUMMARY_SQL = `
  SELECT c.id,
         c.last_message_at                          AS lastMessageAt,
         u.id AS otherId, u.username AS otherUsername, u.name AS otherName, u.avatar AS otherAvatar,
         other.last_read_at                         AS otherLastReadAt,
         other.delivered_at                         AS otherDeliveredAt,
         lm.id AS lastId, CASE WHEN lm.view_once = 1 THEN '' ELSE lm.text END AS lastText, lm.view_once AS lastViewOnce,
         CASE WHEN lm.view_once = 1 THEN NULL ELSE lm.enc END AS lastEnc,
         lm.sender_id AS lastSenderId, lm.created_at AS lastCreatedAt, lm.deleted_at AS lastDeletedAt,
         lf.id AS fId, lf.name AS fName, lf.type AS fType, lf.size AS fSize, lf.width AS fWidth, lf.height AS fHeight,
         lf.duration AS fDuration, lf.waveform AS fWaveform, lf.encrypted AS fEnc,
         lm.sticker AS lastSticker, ls.kind AS lastStickerKind,
         (SELECT COUNT(*) FROM messages x
           WHERE x.conversation_id = c.id AND x.sender_id != me.user_id AND x.created_at > me.last_read_at) AS unread,
         me.muted_until AS mutedUntil, c.disappear_secs AS disappearSecs,
         c.standin_by AS standinBy, c.standin_delay AS standinDelay, me.user_id AS viewerId
    FROM members me
    JOIN conversations c ON c.id = me.conversation_id
    JOIN members other   ON other.conversation_id = c.id AND other.user_id != me.user_id
    JOIN users u         ON u.id = other.user_id
    LEFT JOIN messages lm ON lm.id = (
      SELECT x.id FROM messages x WHERE x.conversation_id = c.id
         AND NOT EXISTS (SELECT 1 FROM hidden_messages h WHERE h.message_id = x.id AND h.user_id = me.user_id)
       ORDER BY x.created_at DESC, x.id DESC LIMIT 1)
    LEFT JOIN files lf ON lf.id = lm.file_id
    LEFT JOIN stickers ls ON ls.id = lm.sticker
   WHERE me.user_id = ? AND c.dm_key IS NOT NULL`; // 1:1 chats (groups: GROUP_SUMMARY_SQL)

type SummaryRow = {
  id: string;
  lastMessageAt: number;
  otherId: string;
  otherUsername: string;
  otherName: string;
  otherAvatar: number | null;
  otherLastReadAt: number;
  otherDeliveredAt: number | null;
  lastId: string | null;
  lastText: string | null;
  lastDeletedAt?: number | null;
  lastViewOnce: number | null;
  lastEnc: string | null;
  lastSenderId: string | null;
  lastCreatedAt: number | null;
  lastSticker: string | null;
  mutedUntil: number;
  disappearSecs: number;
  standinBy: string | null;
  standinDelay: number;
  viewerId: string;
  lastStickerKind: "sticker" | "gif" | null;
  unread: number;
} & FileCols;

type FileCols = {
  fId: string | null;
  fName: string | null;
  fType: string | null;
  fSize: number | null;
  fWidth: number | null;
  fHeight: number | null;
  fDuration: number | null;
  fWaveform: string | null;
  fEnc?: number | null;
};

const fileOf = (r: FileCols): FileMeta | null =>
  r.fId
    ? {
        id: r.fId,
        name: r.fName!,
        type: r.fType!,
        size: r.fSize!,
        width: r.fWidth,
        height: r.fHeight,
        duration: r.fDuration,
        waveform: parseWaveform(r.fWaveform),
        ...(r.fEnc ? { encrypted: true } : {}),
      }
    : null;

const GROUP_SUMMARY_SQL = `
  SELECT c.id,
         c.last_message_at                          AS lastMessageAt,
         c.name                                     AS groupName,
         (SELECT MIN(o.last_read_at) FROM members o
           WHERE o.conversation_id = c.id AND o.user_id != me.user_id) AS otherLastReadAt,
         (SELECT MIN(MAX(o.delivered_at, o.last_read_at)) FROM members o
           WHERE o.conversation_id = c.id AND o.user_id != me.user_id) AS otherDeliveredAt,
         lm.id AS lastId, CASE WHEN lm.view_once = 1 THEN '' ELSE lm.text END AS lastText, lm.view_once AS lastViewOnce,
         CASE WHEN lm.view_once = 1 THEN NULL ELSE lm.enc END AS lastEnc,
         lm.sender_id AS lastSenderId, lm.created_at AS lastCreatedAt, lm.deleted_at AS lastDeletedAt,
         lf.id AS fId, lf.name AS fName, lf.type AS fType, lf.size AS fSize, lf.width AS fWidth, lf.height AS fHeight,
         lf.duration AS fDuration, lf.waveform AS fWaveform, lf.encrypted AS fEnc,
         lm.sticker AS lastSticker, ls.kind AS lastStickerKind,
         (SELECT COUNT(*) FROM messages x
           WHERE x.conversation_id = c.id AND x.sender_id != me.user_id AND x.created_at > me.last_read_at) AS unread,
         me.muted_until AS mutedUntil, c.disappear_secs AS disappearSecs,
         c.standin_by AS standinBy, c.standin_delay AS standinDelay, me.user_id AS viewerId
    FROM members me
    JOIN conversations c ON c.id = me.conversation_id
    LEFT JOIN messages lm ON lm.id = (
      SELECT x.id FROM messages x WHERE x.conversation_id = c.id
         AND NOT EXISTS (SELECT 1 FROM hidden_messages h WHERE h.message_id = x.id AND h.user_id = me.user_id)
       ORDER BY x.created_at DESC, x.id DESC LIMIT 1)
    LEFT JOIN files lf ON lf.id = lm.file_id
    LEFT JOIN stickers ls ON ls.id = lm.sticker
   WHERE me.user_id = ? AND c.dm_key IS NULL`;

type GroupRow = Omit<SummaryRow, "otherId" | "otherUsername" | "otherName" | "otherAvatar" | "otherLastReadAt"> & {
  groupName: string | null;
  otherLastReadAt: number | null;
};

function groupMembers(conversationId: string): User[] {
  return (
    db
      .prepare(
        `SELECT u.id, u.username, u.name, u.avatar FROM members m JOIN users u ON u.id = m.user_id
          WHERE m.conversation_id = ? ORDER BY m.rowid`,
      )
      .all(conversationId) as User[]
  ).map((u) => ({ id: u.id, username: u.username, name: u.name, avatar: u.avatar ?? null }));
}

function toGroupSummary(r: GroupRow): ConversationSummary {
  const name = r.groupName ?? "Group";
  return {
    ...toSummary({ ...r, otherId: r.id, otherUsername: "", otherName: name, otherAvatar: null, otherLastReadAt: r.otherLastReadAt ?? 0 }),
    kind: "group",
    members: groupMembers(r.id),
  };
}

function toSummary(r: SummaryRow): ConversationSummary {
  return {
    id: r.id,
    kind: "dm",
    lastMessageAt: r.lastMessageAt,
    other: { id: r.otherId, username: r.otherUsername, name: r.otherName, avatar: r.otherAvatar },
    otherLastReadAt: r.otherLastReadAt,
    otherDeliveredAt: Math.max(r.otherDeliveredAt ?? 0, r.otherLastReadAt ?? 0),
    unread: r.unread,
    mutedUntil: r.mutedUntil === -1 || r.mutedUntil > Date.now() ? r.mutedUntil : 0,
    disappearSecs: r.disappearSecs,
    ...(r.standinBy ? { plain: true } : {}),
    ...(standinAllowed(r.viewerId) ? { standin: { on: r.standinBy === r.viewerId, delaySecs: r.standinDelay } } : {}),
    lastMessage: r.lastId
      ? {
          id: r.lastId,
          conversationId: r.id,
          senderId: r.lastSenderId!,
          text: r.lastText!,
          ...(r.lastViewOnce ? { viewOnce: true } : {}),
          enc: r.lastEnc,
          createdAt: r.lastCreatedAt!,
          file: fileOf(r),
          sticker: stickerOf(r.lastSticker, r.lastStickerKind, null, null),
          ...(r.lastDeletedAt ? { deletedAt: r.lastDeletedAt } : {}),
        }
      : null,
  };
}

/** My 1:1 chats and groups, newest activity first. */
export function listConversations(userId: string) {
  const dms = (db.prepare(SUMMARY_SQL).all(userId) as SummaryRow[]).map(toSummary);
  const groups = (db.prepare(GROUP_SUMMARY_SQL).all(userId) as GroupRow[]).map(toGroupSummary);
  return [...dms, ...groups].sort((a, b) => b.lastMessageAt - a.lastMessageAt);
}

export function getConversation(userId: string, conversationId: string) {
  const row = db.prepare(`${SUMMARY_SQL} AND c.id = ?`).get(userId, conversationId) as SummaryRow | undefined;
  if (row) return toSummary(row);
  const group = db.prepare(`${GROUP_SUMMARY_SQL} AND c.id = ?`).get(userId, conversationId) as GroupRow | undefined;
  return group ? toGroupSummary(group) : null;
}

/** A group's name (null for a 1:1 chat). */
export function groupName(conversationId: string) {
  const r = db.prepare("SELECT name FROM conversations WHERE id = ? AND dm_key IS NULL").get(conversationId) as { name: string | null } | undefined;
  return r ? (r.name ?? "Group") : null;
}

export function memberIds(conversationId: string) {
  return (db.prepare("SELECT user_id FROM members WHERE conversation_id = ?").all(conversationId) as { user_id: string }[]).map(
    (r) => r.user_id,
  );
}

export function isMember(userId: string, conversationId: string) {
  return !!db.prepare("SELECT 1 FROM members WHERE conversation_id = ? AND user_id = ?").get(conversationId, userId);
}

/** Returns the 1:1 conversation between two users, creating it if needed. */
export function openDirectConversation(userId: string, otherId: string) {
  const key = [userId, otherId].sort().join(":");
  return transaction(() => {
    const existing = db.prepare("SELECT id FROM conversations WHERE dm_key = ?").get(key) as { id: string } | undefined;
    if (existing) return { id: existing.id, created: false };
    const id = randomUUID();
    const now = Date.now();
    db.prepare("INSERT INTO conversations (id, dm_key, created_at, last_message_at) VALUES (?, ?, ?, ?)").run(id, key, now, now);
    const add = db.prepare("INSERT INTO members (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)");
    add.run(id, userId, now);
    add.run(id, otherId, 0);
    return { id, created: true };
  });
}

const MESSAGE_SQL = `
  SELECT m.id, m.conversation_id AS conversationId, m.sender_id AS senderId, m.text, m.created_at AS createdAt,
         m.edited_at AS editedAt, m.deleted_at AS deletedAt, m.view_once AS vo, m.enc, m.expires_at AS expiresAt, m.by_ai AS byAiRaw,
         (SELECT group_concat(o.user_id) FROM view_once_opens o WHERE o.message_id = m.id) AS openedCsv, m.sticker AS stickerId, st.kind AS sKind, st.width AS sWidth, st.height AS sHeight,
         f.id AS fId, f.name AS fName, f.type AS fType, f.size AS fSize, f.width AS fWidth, f.height AS fHeight,
         f.duration AS fDuration, f.waveform AS fWaveform, f.encrypted AS fEnc,
         r.id AS rId, r.sender_id AS rSender,
         CASE WHEN r.deleted_at IS NOT NULL THEN 'This message was deleted'
              WHEN r.sticker IS NULL THEN r.text
              WHEN rs.kind = 'gif' THEN '🎞️ GIF' ELSE '💗 Sticker' END AS rText,
         rf.type AS rFileType, r.view_once AS rViewOnce
    FROM messages m
    LEFT JOIN files f ON f.id = m.file_id
    LEFT JOIN stickers st ON st.id = m.sticker
    LEFT JOIN messages r ON r.id = m.reply_to
    LEFT JOIN files rf ON rf.id = r.file_id
    LEFT JOIN stickers rs ON rs.id = r.sticker`;

type MessageRow = Omit<Message, "file" | "replyTo" | "sticker" | "viewOnce" | "openedBy" | "locked" | "sealed"> &
  FileCols & {
    rId: string | null;
    rSender: string | null;
    rText: string | null;
    rFileType: string | null;
    rViewOnce: number | null;
    vo: number;
    byAiRaw: number;
    openedCsv: string | null;
    stickerId: string | null;
    sKind: "sticker" | "gif" | null;
    sWidth: number | null;
    sHeight: number | null;
  };

function stickerOf(id: string | null, kind: "sticker" | "gif" | null, width: number | null, height: number | null): Sticker | null {
  if (!id) return null;
  if (id.startsWith("b:")) return builtinSticker(id.slice(2));
  return kind ? { id, kind, url: `/api/stickers/${id}`, width, height } : null;
}

function toMessage({ fId, fName, fType, fSize, fWidth, fHeight, fDuration, fWaveform, fEnc, rId, rSender, rText, rFileType, rViewOnce, vo, byAiRaw, openedCsv, stickerId, sKind, sWidth, sHeight, ...m }: MessageRow): Message {
  const viewOnce = vo === 1;
  return {
    ...m,
    ...(byAiRaw ? { byAi: true } : {}),
    ...(viewOnce ? { viewOnce: true, openedBy: openedCsv ? openedCsv.split(",") : [] } : {}),
    sticker: stickerOf(stickerId, sKind, sWidth, sHeight),
    editedAt: m.editedAt ?? null,
    deletedAt: m.deletedAt ?? null,
    file: fileOf({ fId, fName, fType, fSize, fWidth, fHeight, fDuration, fWaveform, fEnc }),
    // A reply to a view-once photo never quotes its caption or shows it, just what it was.
    replyTo: rId
      ? rViewOnce
        ? { id: rId, senderId: rSender!, text: rFileType?.startsWith("video/") ? "① Video" : "① Photo", fileType: null }
        : { id: rId, senderId: rSender!, text: rText!.slice(0, 200), fileType: rFileType }
      : null,
  };
}

export function listMessages(conversationId: string, limit = 300, viewerId?: string): Message[] {
  // "Delete for me": what this person hid never comes back to them.
  const rows = db
    .prepare(
      `${MESSAGE_SQL} WHERE m.conversation_id = ?
         AND NOT EXISTS (SELECT 1 FROM hidden_messages h WHERE h.message_id = m.id AND h.user_id = ?)
       ORDER BY m.created_at DESC, m.id DESC LIMIT ?`,
    )
    .all(conversationId, viewerId ?? "", limit) as unknown as MessageRow[];
  // Only the sender is told which of their messages their AI wrote.
  return rows.reverse().map((r) => forViewer(toMessage(r), viewerId));
}

export function forViewer(m: Message, viewerId?: string): Message {
  if (!m.byAi || !viewerId || m.senderId === viewerId) return m;
  const { byAi: _hidden, ...rest } = m;
  void _hidden;
  return rest;
}

/**
 * The super-admin (DECHAT_SUPER_ADMINS: usernames or emails, comma-separated). Has every
 * admin power, and is the only one who can use the AI stand-in. Locally (no list): anyone.
 */
export function isSuperAdmin(userId: string) {
  const u = db.prepare("SELECT username, email FROM users WHERE id = ?").get(userId) as { username: string; email: string | null } | undefined;
  if (!u) return false;
  const list = (process.env.DECHAT_SUPER_ADMINS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return process.env.NODE_ENV === "development";
  return list.includes(u.username.toLowerCase()) || (!!u.email && list.includes(u.email.toLowerCase()));
}

/** Who may use an AI stand-in: the super-admin. */
export const standinAllowed = (userId: string) => isSuperAdmin(userId);

/** A chat where messages travel readable (an AI stand-in is on). */
export const isPlainChat = (conversationId: string) =>
  !!(db.prepare("SELECT standin_by FROM conversations WHERE id = ?").get(conversationId) as { standin_by: string | null } | undefined)?.standin_by;

export function getMessage(messageId: string): Message | null {
  const row = db.prepare(`${MESSAGE_SQL} WHERE m.id = ?`).get(messageId) as unknown as MessageRow | undefined;
  return row ? toMessage(row) : null;
}

/** A message in this chat to quote above a reply (null if it isn't one). */
function replyQuote(conversationId: string, replyTo: unknown): ReplyQuote | null {
  if (typeof replyTo !== "string" || !UUID_RE.test(replyTo)) return null;
  const r = db
    .prepare(
      `SELECT m.id, m.sender_id AS senderId, m.text, f.type AS fileType, m.sticker, st.kind AS stickerKind
         FROM messages m LEFT JOIN files f ON f.id = m.file_id LEFT JOIN stickers st ON st.id = m.sticker
        WHERE m.id = ? AND m.conversation_id = ?`,
    )
    .get(replyTo, conversationId) as (ReplyQuote & { sticker: string | null; stickerKind: string | null }) | undefined;
  if (!r) return null;
  const { sticker, stickerKind, ...q } = r;
  const text = sticker ? (stickerKind === "gif" ? "🎞️ GIF" : "💗 Sticker") : q.text;
  return { ...q, text: text.slice(0, 200) };
}

/** Change the text of my own message. Returns the updated message, or an error. */
export function editMessage(
  userId: string,
  conversationId: string,
  messageId: string,
  text: string,
  enc: string | null = null,
): Message | { error: string } {
  const m = getMessage(messageId);
  if (!m || m.conversationId !== conversationId) return { error: "Message not found" };
  if (m.senderId !== userId) return { error: "You can only edit your own messages" };
  if (m.deletedAt) return { error: "This message was deleted" };
  if (Date.now() - m.createdAt > EDIT_WINDOW_MS) return { error: "Messages can only be edited for 24 hours" };
  if (enc) {
    db.prepare("UPDATE messages SET text = '', enc = ?, edited_at = ? WHERE id = ?").run(enc, Date.now(), messageId);
    return getMessage(messageId)!;
  }
  if (!text && !m.file) return { error: "Message is empty" };
  if (text === m.text) return m;
  db.prepare("UPDATE messages SET text = ?, edited_at = ? WHERE id = ?").run(text, Date.now(), messageId);
  return getMessage(messageId)!;
}

/**
 * Delete for everyone: my own message within DELETE_WINDOW_MS, or any message in a group I
 * created. Its text, envelope, file, sticker and quote go; the row stays as a "deleted" line,
 * so the chat doesn't jump and replies to it still make sense. Returns the file to clean up.
 */
export function deleteForEveryone(userId: string, conversationId: string, messageId: string): { fileId: string | null; at: number } | { error: string; status: number } {
  const m = db
    .prepare("SELECT sender_id, created_at, deleted_at, file_id FROM messages WHERE id = ? AND conversation_id = ?")
    .get(messageId, conversationId) as { sender_id: string; created_at: number; deleted_at: number | null; file_id: string | null } | undefined;
  if (!m) return { error: "Message not found", status: 404 };
  if (m.deleted_at) return { fileId: null, at: m.deleted_at };
  const groupAdmin = !!db.prepare("SELECT 1 FROM conversations WHERE id = ? AND dm_key IS NULL AND created_by = ?").get(conversationId, userId);
  if (m.sender_id !== userId && !groupAdmin) return { error: "You can only delete your own messages for everyone", status: 403 };
  if (m.sender_id === userId && !groupAdmin && Date.now() - m.created_at > DELETE_WINDOW_MS)
    return { error: "Too late to delete this for everyone. You can still delete it for yourself.", status: 400 };
  const at = Date.now();
  transaction(() => {
    db.prepare(
      `UPDATE messages SET text = '', enc = NULL, file_id = NULL, sticker = NULL, reply_to = NULL, view_once = 0,
              edited_at = NULL, expires_at = NULL, deleted_at = ? WHERE id = ?`,
    ).run(at, messageId);
    db.prepare("DELETE FROM view_once_opens WHERE message_id = ?").run(messageId);
  });
  return { fileId: m.file_id, at };
}

/** Delete for me: hide any message in a chat I'm in, on all my devices. */
export function hideForMe(userId: string, conversationId: string, messageId: string) {
  const ok = db.prepare("SELECT 1 FROM messages WHERE id = ? AND conversation_id = ?").get(messageId, conversationId);
  if (!ok) return false;
  db.prepare("INSERT OR IGNORE INTO hidden_messages (user_id, message_id) VALUES (?, ?)").run(userId, messageId);
  return true;
}

/**
 * Seal my own old (readable) messages: replace their text with an envelope made on my phone.
 * Only the sender may do this for their messages, so nobody can rewrite someone else's past.
 */
export function sealOldMessages(userId: string, conversationId: string, items: { id: string; enc: string; fileId?: string | null }[]) {
  let done = 0;
  const upd = db.prepare(
    `UPDATE messages SET text = '', enc = ?, file_id = COALESCE(?, file_id)
      WHERE id = ? AND conversation_id = ? AND sender_id = ? AND (enc IS NULL OR ? IS NOT NULL)`,
  );
  transaction(() => {
    for (const it of items) done += Number(upd.run(it.enc, it.fileId ?? null, it.id, conversationId, userId, it.fileId ?? null).changes);
  });
  return done;
}

/**
 * My messages in a chat that still have something readable on the server, oldest first: not sealed
 * yet, or sealed but with a file that was never encrypted (an earlier try couldn't fetch it).
 */
export function myPlainMessages(userId: string, conversationId: string, limit = 200): Message[] {
  const rows = db
    .prepare(
      `${MESSAGE_SQL} WHERE m.conversation_id = ? AND m.sender_id = ? AND m.sticker IS NULL AND m.text NOT LIKE '📞 %'
         AND (m.enc IS NULL OR (m.file_id IS NOT NULL AND m.view_once = 0 AND f.encrypted = 0))
       ORDER BY m.created_at LIMIT ?`,
    )
    .all(conversationId, userId, limit) as unknown as MessageRow[];
  return rows.map(toMessage);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A message I already sent with this id (a retry whose first try did get through, but
 * the answer was lost). Sending it again must not make a copy.
 */
export function alreadySent(clientId: unknown, senderId: string, conversationId: string): Message | null {
  if (typeof clientId !== "string" || !UUID_RE.test(clientId)) return null;
  const row = db
    .prepare("SELECT id FROM messages WHERE id = ? AND sender_id = ? AND conversation_id = ?")
    .get(clientId.toLowerCase(), senderId, conversationId) as { id: string } | undefined;
  return row ? getMessage(row.id) : null;
}

export function createMessage(
  senderId: string,
  conversationId: string,
  text: string,
  clientId?: unknown,
  file: FileMeta | null = null,
  replyTo?: unknown,
  sticker: Sticker | null = null,
  viewOnce = false,
  enc: string | null = null,
): Message {
  const quote = replyQuote(conversationId, replyTo);
  // Accept the client's id so optimistic messages reconcile without duplicates.
  const id = typeof clientId === "string" && UUID_RE.test(clientId) ? clientId.toLowerCase() : randomUUID();
  return transaction(() => {
    const dupe = db.prepare("SELECT 1 FROM messages WHERE id = ?").get(id);
    const finalId = dupe ? randomUUID() : id;
    const now = Date.now();
    const secs = (db.prepare("SELECT disappear_secs FROM conversations WHERE id = ?").get(conversationId) as { disappear_secs: number } | undefined)
      ?.disappear_secs;
    // Disappearing messages apply to messages, not the notes about settings or calls.
    const expiresAt = secs && !text.startsWith(NOTE_PREFIX) ? now + secs * 1000 : null;
    db.prepare(
      "INSERT INTO messages (id, conversation_id, sender_id, text, created_at, file_id, reply_to, sticker, view_once, enc, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(finalId, conversationId, senderId, enc ? "" : text, now, file?.id ?? null, quote?.id ?? null, sticker?.id ?? null, viewOnce ? 1 : 0, enc, expiresAt);
    db.prepare("UPDATE conversations SET last_message_at = ? WHERE id = ?").run(now, conversationId);
    db.prepare("UPDATE members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?").run(now, conversationId, senderId);
    return {
      id: finalId,
      conversationId,
      senderId,
      text: enc ? "" : text,
      createdAt: now,
      file,
      sticker,
      replyTo: quote,
      editedAt: null,
      enc,
      expiresAt,
      ...(viewOnce ? { viewOnce: true, openedBy: [] } : {}),
    };
  });
}

export function markRead(userId: string, conversationId: string) {
  const at = Date.now();
  db.prepare("UPDATE members SET last_read_at = MAX(last_read_at, ?) WHERE conversation_id = ? AND user_id = ?").run(
    at,
    conversationId,
    userId,
  );
  return at;
}

/** True for a group Duet room (rooms have no dm_key). */
export function isRoom(conversationId: string) {
  return !!db.prepare("SELECT 1 FROM conversations WHERE id = ? AND dm_key IS NULL").get(conversationId);
}

/** The other person in a 1:1 chat (undefined for a room). */
export function otherMember(userId: string, conversationId: string) {
  if (isRoom(conversationId)) return undefined;
  return (
    db.prepare("SELECT user_id FROM members WHERE conversation_id = ? AND user_id != ?").get(conversationId, userId) as
      | { user_id: string }
      | undefined
  )?.user_id;
}

/** Mute a chat for me: until a time, -1 for always, 0 to unmute. */
export function setMute(userId: string, conversationId: string, until: number) {
  db.prepare("UPDATE members SET muted_until = ? WHERE conversation_id = ? AND user_id = ?").run(until, conversationId, userId);
}

/** Of these people, those who muted this chat (no notifications for them). */
export function mutedIn(conversationId: string, userIds: string[]) {
  const now = Date.now();
  return new Set(
    (
      db
        .prepare(
          `SELECT user_id FROM members WHERE conversation_id = ? AND (muted_until = -1 OR muted_until > ?)
             AND user_id IN (SELECT value FROM json_each(?))`,
        )
        .all(conversationId, now, JSON.stringify(userIds)) as { user_id: string }[]
    ).map((r) => r.user_id),
  );
}

export function setDisappearing(conversationId: string, secs: number) {
  db.prepare("UPDATE conversations SET disappear_secs = ? WHERE id = ?").run(secs, conversationId);
}

/** Disappearing messages whose time is up: delete them (and files no longer used). */
export function takeExpired(now = Date.now()) {
  const rows = db
    .prepare("SELECT id, conversation_id, file_id FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ? LIMIT 500")
    .all(now) as { id: string; conversation_id: string; file_id: string | null }[];
  if (!rows.length) return [];
  transaction(() => {
    const del = db.prepare("DELETE FROM messages WHERE id = ?");
    // Replies that quoted them lose the quote rather than block the delete.
    const unquote = db.prepare("UPDATE messages SET reply_to = NULL WHERE reply_to = ?");
    for (const r of rows) {
      unquote.run(r.id);
      del.run(r.id);
    }
  });
  return rows;
}

/** Groups both of us are in. */
export function groupsInCommon(a: string, b: string) {
  return (
    db
      .prepare(
        `SELECT c.id, c.name, (SELECT count(*) FROM members x WHERE x.conversation_id = c.id) AS size
           FROM conversations c
           JOIN members ma ON ma.conversation_id = c.id AND ma.user_id = ?
           JOIN members mb ON mb.conversation_id = c.id AND mb.user_id = ?
          WHERE c.dm_key IS NULL ORDER BY c.last_message_at DESC`,
      )
      .all(a, b) as { id: string; name: string | null; size: number }[]
  ).map((r) => ({ id: r.id, name: r.name ?? "Group", size: r.size }));
}

/**
 * My device got the messages in these chats (or all my chats): move my "delivered" mark to now.
 * Returns the chats where that newly covers someone else's message (they get ✓✓).
 */
export function markDelivered(userId: string, conversationId?: string) {
  const now = Date.now();
  const rows = db
    .prepare(
      `SELECT m.conversation_id AS id FROM members m
        WHERE m.user_id = ? ${conversationId ? "AND m.conversation_id = ?" : ""}
          AND EXISTS (SELECT 1 FROM messages x WHERE x.conversation_id = m.conversation_id
                        AND x.sender_id != m.user_id AND x.created_at > MAX(m.delivered_at, m.last_read_at))`,
    )
    .all(...(conversationId ? [userId, conversationId] : [userId])) as { id: string }[];
  const upd = db.prepare("UPDATE members SET delivered_at = MAX(delivered_at, ?) WHERE user_id = ? AND conversation_id = ?");
  for (const r of rows) upd.run(now, userId, r.id);
  return { at: now, conversations: rows.map((r) => r.id) };
}
