import "server-only";
import { randomUUID } from "node:crypto";
import { db, transaction } from "./db";
import { inCircle } from "./circle";
import { duets } from "./duet";
import { deleteFile } from "./files";
import { hub } from "./realtime";
import type { DuetRoom, User } from "@/lib/types";

/**
 * Group Duet rooms: a conversation with a name, several members and no dm_key.
 * Groups: they have their own chat and Duet (both keyed by conversation id).
 */
export const ROOM_NAME_MAX = 40;
export const ROOM_MAX_MEMBERS = 30;

export class RoomError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

function membersOf(roomId: string): User[] {
  return (
    db
      .prepare(
        `SELECT u.id, u.username, u.name, u.avatar FROM members m JOIN users u ON u.id = m.user_id
          WHERE m.conversation_id = ? ORDER BY m.rowid`,
      )
      .all(roomId) as User[]
  ).map((u) => ({ id: u.id, username: u.username, name: u.name, avatar: u.avatar ?? null }));
}

function memberIdsOf(roomId: string) {
  return membersOf(roomId).map((u) => u.id);
}

export function listRooms(userId: string): DuetRoom[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.created_by AS createdBy FROM members m JOIN conversations c ON c.id = m.conversation_id
        WHERE m.user_id = ? AND c.dm_key IS NULL ORDER BY c.last_message_at DESC`,
    )
    .all(userId) as { id: string; name: string | null; createdBy: string | null }[];
  return rows.map((r) => ({ id: r.id, name: r.name ?? "Group", createdBy: r.createdBy ?? "", members: membersOf(r.id) }));
}

export function getRoom(userId: string, roomId: string): DuetRoom | null {
  return listRooms(userId).find((r) => r.id === roomId) ?? null;
}

const cleanName = (input: unknown) => String(input ?? "").trim().replace(/\s+/g, " ").slice(0, ROOM_NAME_MAX);

/** Only people in my circle can be added, and only by a member. */
function checkInvitees(userId: string, ids: unknown): string[] {
  const list = Array.isArray(ids) ? [...new Set(ids.map(String))].filter((id) => id !== userId) : [];
  for (const id of list) if (!inCircle(userId, id)) throw new RoomError("You can only add people in your circle", 403);
  return list;
}

const tell = (ids: string[]) => hub.publish(ids, { type: "rooms" });

export function createRoom(userId: string, name: unknown, memberIds: unknown): DuetRoom {
  const title = cleanName(name);
  if (!title) throw new RoomError("Give the group a name");
  const invitees = checkInvitees(userId, memberIds);
  if (!invitees.length) throw new RoomError("Add at least one person");
  if (invitees.length + 1 > ROOM_MAX_MEMBERS) throw new RoomError(`A group holds up to ${ROOM_MAX_MEMBERS} people`);
  const id = randomUUID();
  const now = Date.now();
  transaction(() => {
    db.prepare("INSERT INTO conversations (id, dm_key, created_at, last_message_at, name, created_by) VALUES (?, NULL, ?, ?, ?, ?)").run(
      id,
      now,
      now,
      title,
      userId,
    );
    const add = db.prepare("INSERT INTO members (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)");
    add.run(id, userId, now);
    for (const m of invitees) add.run(id, m, 0);
  });
  tell([userId, ...invitees]);
  return getRoom(userId, id)!;
}

function requireMember(userId: string, roomId: string) {
  const ok = db
    .prepare("SELECT 1 FROM members m JOIN conversations c ON c.id = m.conversation_id WHERE m.conversation_id = ? AND m.user_id = ? AND c.dm_key IS NULL")
    .get(roomId, userId);
  if (!ok) throw new RoomError("Group not found", 404);
}

export function renameRoom(userId: string, roomId: string, name: unknown) {
  requireMember(userId, roomId);
  const title = cleanName(name);
  if (!title) throw new RoomError("Give the group a name");
  db.prepare("UPDATE conversations SET name = ? WHERE id = ?").run(title, roomId);
  tell(memberIdsOf(roomId));
  return getRoom(userId, roomId)!;
}

export function addToRoom(userId: string, roomId: string, ids: unknown) {
  requireMember(userId, roomId);
  const current = new Set(memberIdsOf(roomId));
  const invitees = checkInvitees(userId, ids).filter((id) => !current.has(id));
  if (current.size + invitees.length > ROOM_MAX_MEMBERS) throw new RoomError(`A group holds up to ${ROOM_MAX_MEMBERS} people`);
  const add = db.prepare("INSERT OR IGNORE INTO members (conversation_id, user_id, last_read_at) VALUES (?, ?, 0)");
  transaction(() => invitees.forEach((m) => add.run(roomId, m)));
  tell(memberIdsOf(roomId));
  return { room: getRoom(userId, roomId)!, added: invitees };
}

/** Leave a room; the last one out closes it. */
export async function leaveRoom(userId: string, roomId: string) {
  requireMember(userId, roomId);
  const before = memberIdsOf(roomId);
  db.prepare("DELETE FROM members WHERE conversation_id = ? AND user_id = ?").run(roomId, userId);
  const left = before.filter((id) => id !== userId);
  if (!left.length) {
    duets.stop(roomId);
    // Its uploads go too, unless another chat reuses them: those move to that chat.
    const files = db.prepare("SELECT id FROM files WHERE conversation_id = ?").all(roomId) as { id: string }[];
    for (const f of files) {
      const home = db
        .prepare(
          `SELECT conversation_id AS id FROM messages WHERE file_id = ? AND conversation_id != ?
           UNION SELECT conversation_id FROM duet_media WHERE file_id = ? AND conversation_id != ? LIMIT 1`,
        )
        .get(f.id, roomId, f.id, roomId) as { id: string } | undefined;
      if (home) db.prepare("UPDATE files SET conversation_id = ? WHERE id = ?").run(home.id, f.id);
      else await deleteFile(f.id).catch(() => {});
    }
    db.prepare("DELETE FROM conversations WHERE id = ?").run(roomId); // cascades its Duet library
  } else {
    duets.listen(roomId, userId, false);
  }
  tell(before);
}
