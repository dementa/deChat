import { standinAllowed } from "@/server/chat";
import { error, json, withUser } from "@/server/http";
import { markNotesRead, notesFor } from "@/server/standin";

/** Notes my AI left me ("Praise said hi"), newest first. */
export async function GET() {
  return withUser((user) => (standinAllowed(user.id) ? json({ notes: notesFor(user.id) }) : error("Not available", 404)));
}

/** I've seen them. */
export async function POST() {
  return withUser((user) => {
    markNotesRead(user.id);
    return json({ ok: true });
  });
}
