import "server-only";
import { randomUUID } from "node:crypto";
import { db, transaction } from "./db";
import { parseWaveform } from "./files";
import { builtinSticker, EDIT_WINDOW_MS, type ConversationSummary, type FileMeta, type Message, type ReplyQuote, type Sticker, type User } from "@/lib/types";

const SUMMARY_SQL = `
  SELECT c.id,
         c.last_message_at                          AS lastMessageAt,
         u.id AS otherId, u.username AS otherUsername, u.name AS otherName, u.avatar AS otherAvatar,
         other.last_read_at                         AS otherLastReadAt,
         lm.id AS lastId, lm.text AS lastText, lm.sender_id AS lastSenderId, lm.created_at AS lastCreatedAt,
         lf.id AS fId, lf.name AS fName, lf.type AS fType, lf.size AS fSize, lf.width AS fWidth, lf.height AS fHeight,
         lf.duration AS fDuration, lf.waveform AS fWaveform,
         lm.sticker AS lastSticker, ls.kind AS lastStickerKind,
         (SELECT COUNT(*) FROM messages x
           WHERE x.conversation_id = c.id AND x.sender_id != me.user_id AND x.created_at > me.last_read_at) AS unread
    FROM members me
    JOIN conversations c ON c.id = me.conversation_id
    JOIN members other   ON other.conversation_id = c.id AND other.user_id != me.user_id
    JOIN users u         ON u.id = other.user_id
    LEFT JOIN messages lm ON lm.id = (
      SELECT id FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1)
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
  lastId: string | null;
  lastText: string | null;
  lastSenderId: string | null;
  lastCreatedAt: number | null;
  lastSticker: string | null;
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
      }
    : null;

const GROUP_SUMMARY_SQL = `
  SELECT c.id,
         c.last_message_at                          AS lastMessageAt,
         c.name                                     AS groupName,
         (SELECT MIN(o.last_read_at) FROM members o
           WHERE o.conversation_id = c.id AND o.user_id != me.user_id) AS otherLastReadAt,
         lm.id AS lastId, lm.text AS lastText, lm.sender_id AS lastSenderId, lm.created_at AS lastCreatedAt,
         lf.id AS fId, lf.name AS fName, lf.type AS fType, lf.size AS fSize, lf.width AS fWidth, lf.height AS fHeight,
         lf.duration AS fDuration, lf.waveform AS fWaveform,
         lm.sticker AS lastSticker, ls.kind AS lastStickerKind,
         (SELECT COUNT(*) FROM messages x
           WHERE x.conversation_id = c.id AND x.sender_id != me.user_id AND x.created_at > me.last_read_at) AS unread
    FROM members me
    JOIN conversations c ON c.id = me.conversation_id
    LEFT JOIN messages lm ON lm.id = (
      SELECT id FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1)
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
    unread: r.unread,
    lastMessage: r.lastId
      ? {
          id: r.lastId,
          conversationId: r.id,
          senderId: r.lastSenderId!,
          text: r.lastText!,
          createdAt: r.lastCreatedAt!,
          file: fileOf(r),
          sticker: stickerOf(r.lastSticker, r.lastStickerKind, null, null),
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
         m.edited_at AS editedAt, m.sticker AS stickerId, st.kind AS sKind, st.width AS sWidth, st.height AS sHeight,
         f.id AS fId, f.name AS fName, f.type AS fType, f.size AS fSize, f.width AS fWidth, f.height AS fHeight,
         f.duration AS fDuration, f.waveform AS fWaveform,
         r.id AS rId, r.sender_id AS rSender,
         CASE WHEN r.sticker IS NULL THEN r.text
              WHEN rs.kind = 'gif' THEN '🎞️ GIF' ELSE '💗 Sticker' END AS rText,
         rf.type AS rFileType
    FROM messages m
    LEFT JOIN files f ON f.id = m.file_id
    LEFT JOIN stickers st ON st.id = m.sticker
    LEFT JOIN messages r ON r.id = m.reply_to
    LEFT JOIN files rf ON rf.id = r.file_id
    LEFT JOIN stickers rs ON rs.id = r.sticker`;

type MessageRow = Omit<Message, "file" | "replyTo" | "sticker"> &
  FileCols & {
    rId: string | null;
    rSender: string | null;
    rText: string | null;
    rFileType: string | null;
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

function toMessage({ fId, fName, fType, fSize, fWidth, fHeight, fDuration, fWaveform, rId, rSender, rText, rFileType, stickerId, sKind, sWidth, sHeight, ...m }: MessageRow): Message {
  return {
    ...m,
    sticker: stickerOf(stickerId, sKind, sWidth, sHeight),
    editedAt: m.editedAt ?? null,
    file: fileOf({ fId, fName, fType, fSize, fWidth, fHeight, fDuration, fWaveform }),
    replyTo: rId ? { id: rId, senderId: rSender!, text: rText!.slice(0, 200), fileType: rFileType } : null,
  };
}

export function listMessages(conversationId: string, limit = 300): Message[] {
  const rows = db
    .prepare(`${MESSAGE_SQL} WHERE m.conversation_id = ? ORDER BY m.created_at DESC, m.id DESC LIMIT ?`)
    .all(conversationId, limit) as MessageRow[];
  return rows.reverse().map(toMessage);
}

export function getMessage(messageId: string): Message | null {
  const row = db.prepare(`${MESSAGE_SQL} WHERE m.id = ?`).get(messageId) as MessageRow | undefined;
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
export function editMessage(userId: string, conversationId: string, messageId: string, text: string): Message | { error: string } {
  const m = getMessage(messageId);
  if (!m || m.conversationId !== conversationId) return { error: "Message not found" };
  if (m.senderId !== userId) return { error: "You can only edit your own messages" };
  if (Date.now() - m.createdAt > EDIT_WINDOW_MS) return { error: "Messages can only be edited for 24 hours" };
  if (!text && !m.file) return { error: "Message is empty" };
  if (text === m.text) return m;
  db.prepare("UPDATE messages SET text = ?, edited_at = ? WHERE id = ?").run(text, Date.now(), messageId);
  return getMessage(messageId)!;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createMessage(
  senderId: string,
  conversationId: string,
  text: string,
  clientId?: unknown,
  file: FileMeta | null = null,
  replyTo?: unknown,
  sticker: Sticker | null = null,
): Message {
  const quote = replyQuote(conversationId, replyTo);
  // Accept the client's id so optimistic messages reconcile without duplicates.
  const id = typeof clientId === "string" && UUID_RE.test(clientId) ? clientId.toLowerCase() : randomUUID();
  return transaction(() => {
    const dupe = db.prepare("SELECT 1 FROM messages WHERE id = ?").get(id);
    const finalId = dupe ? randomUUID() : id;
    const now = Date.now();
    db.prepare(
      "INSERT INTO messages (id, conversation_id, sender_id, text, created_at, file_id, reply_to, sticker) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(finalId, conversationId, senderId, text, now, file?.id ?? null, quote?.id ?? null, sticker?.id ?? null);
    db.prepare("UPDATE conversations SET last_message_at = ? WHERE id = ?").run(now, conversationId);
    db.prepare("UPDATE members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?").run(now, conversationId, senderId);
    return { id: finalId, conversationId, senderId, text, createdAt: now, file, sticker, replyTo: quote, editedAt: null };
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
