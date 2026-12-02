import { db } from "@/server/db";
import { error, json, readJson, withUser } from "@/server/http";
import { hub } from "@/server/realtime";
import { LIMITS } from "@/lib/types";

/** The nicknames I gave people: { [userId]: nickname }. Only I see them. */
export async function GET() {
  return withUser((user) => {
    const rows = db.prepare("SELECT user_id, nickname FROM nicknames WHERE owner_id = ?").all(user.id) as { user_id: string; nickname: string }[];
    return json({ nicknames: Object.fromEntries(rows.map((r) => [r.user_id, r.nickname])) });
  });
}

/** Set (or with an empty nickname, clear) what I call someone. Body: { userId, nickname }. */
export async function PUT(req: Request) {
  return withUser(async (user) => {
    const { userId, nickname } = await readJson(req);
    if (typeof userId !== "string" || userId === user.id || !db.prepare("SELECT 1 FROM users WHERE id = ?").get(userId)) {
      return error("Person not found", 404);
    }
    const name = (typeof nickname === "string" ? nickname : "").replace(/\s+/g, " ").trim().slice(0, LIMITS.nameMax);
    if (name) {
      db.prepare(
        "INSERT INTO nicknames (owner_id, user_id, nickname) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET nickname = excluded.nickname",
      ).run(user.id, userId, name);
    } else {
      db.prepare("DELETE FROM nicknames WHERE owner_id = ? AND user_id = ?").run(user.id, userId);
    }
    // My other devices pick it up too.
    hub.publish([user.id], { type: "nicknames" });
    return json({ ok: true });
  });
}
