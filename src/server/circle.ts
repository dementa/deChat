import "server-only";
import { normalizePhone } from "@/lib/phone";
import { db } from "./db";
import type { Circle, Person, Relation, User } from "@/lib/types";

type Row = { requester_id: string; addressee_id: string; status: "pending" | "accepted" };

function link(a: string, b: string) {
  return db
    .prepare(
      `SELECT requester_id, addressee_id, status FROM circle
        WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
    )
    .get(a, b, b, a) as Row | undefined;
}

export function relation(me: string, other: string): Relation {
  const r = link(me, other);
  if (!r) return "none";
  if (r.status === "accepted") return "circle";
  return r.requester_id === me ? "outgoing" : "incoming";
}

export const inCircle = (a: string, b: string) => relation(a, b) === "circle";

/** Ids of everyone in this user's circle (accepted both ways). */
export function circleIds(userId: string): string[] {
  return (
    db
      .prepare(
        `SELECT addressee_id AS id FROM circle WHERE requester_id = ? AND status = 'accepted'
         UNION SELECT requester_id FROM circle WHERE addressee_id = ? AND status = 'accepted'`,
      )
      .all(userId, userId) as { id: string }[]
  ).map((r) => r.id);
}

export function getCircle(userId: string): Circle {
  const q = (sql: string) => db.prepare(sql).all(userId) as User[];
  return {
    circle: (
      db
        .prepare(
          `SELECT u.id, u.username, u.name, u.avatar FROM circle c
             JOIN users u ON u.id = CASE WHEN c.requester_id = ? THEN c.addressee_id ELSE c.requester_id END
            WHERE (c.requester_id = ? OR c.addressee_id = ?) AND c.status = 'accepted'
            ORDER BY u.name COLLATE NOCASE`,
        )
        .all(userId, userId, userId) as User[]
    ).map((u) => ({ ...u })),
    incoming: q(`SELECT u.id, u.username, u.name, u.avatar FROM circle c JOIN users u ON u.id = c.requester_id
                  WHERE c.addressee_id = ? AND c.status = 'pending' ORDER BY c.created_at DESC`).map((u) => ({ ...u })),
    outgoing: q(`SELECT u.id, u.username, u.name, u.avatar FROM circle c JOIN users u ON u.id = c.addressee_id
                  WHERE c.requester_id = ? AND c.status = 'pending' ORDER BY c.created_at DESC`).map((u) => ({ ...u })),
  };
}

/** Send a request, or accept theirs if they already asked. Returns the new relation. */
export function addToCircle(me: string, other: string): Relation {
  const r = link(me, other);
  if (!r) {
    db.prepare("INSERT INTO circle (requester_id, addressee_id, status, created_at) VALUES (?, ?, 'pending', ?)").run(
      me,
      other,
      Date.now(),
    );
    return "outgoing";
  }
  if (r.status === "pending" && r.addressee_id === me) {
    db.prepare("UPDATE circle SET status = 'accepted' WHERE requester_id = ? AND addressee_id = ?").run(other, me);
    return "circle";
  }
  return relation(me, other);
}

/** Decline, cancel, or remove — whichever applies. */
export function removeFromCircle(me: string, other: string) {
  db.prepare(
    "DELETE FROM circle WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)",
  ).run(me, other, other, me);
}

/**
 * Find someone you already know: their exact @username, or the phone number they
 * verified. No browsing, no partial matches, no "people on deChat" list.
 */
export function searchPeople(me: string, q: string, country = ""): Person[] {
  const query = q.trim().replace(/^@/, "");
  if (!query) return [];
  const phone = /^[+\d][\d\s().-]{6,}$/.test(query) ? normalizePhone(query, country) : null;
  // A number is tried as a phone first; usernames can be all digits too.
  const row = ((phone && db.prepare("SELECT id, username, name, avatar FROM users WHERE phone = ? AND id != ?").get(phone, me)) ||
    db.prepare("SELECT id, username, name, avatar FROM users WHERE username = ? COLLATE NOCASE AND id != ?").get(query, me)) as
    | User
    | undefined;
  return row ? [{ id: row.id, username: row.username, name: row.name, avatar: row.avatar ?? null, relation: relation(me, row.id) }] : [];
}
