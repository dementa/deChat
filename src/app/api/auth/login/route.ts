import { track } from "@/server/analytics";
import { findUserForLogin, startSession, verifyPassword } from "@/server/auth";
import { error, json, readJson } from "@/server/http";

export async function POST(req: Request) {
  const body = await readJson(req);
  const username = String(body.username ?? "").trim();
  const password = String(body.password ?? "");

  const row = username ? findUserForLogin(username) : undefined;
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    track(null, "auth", "login_failed");
    return error("Wrong username or password", 401);
  }
  await startSession(row.id);
  track(row.id, "auth", "login", null, { method: "password" });
  return json({ user: { id: row.id, username: row.username, name: row.name } });
}
