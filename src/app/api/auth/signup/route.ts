import { track } from "@/server/analytics";
import { createUser, hashPassword, startSession } from "@/server/auth";
import { AccountError, setEmail } from "@/server/account";
import { db } from "@/server/db";
import { error, json, readJson } from "@/server/http";
import { LIMITS } from "@/lib/types";

export async function POST(req: Request) {
  const body = await readJson(req);
  const username = String(body.username ?? "").trim();
  const name = String(body.name ?? "").trim();
  const password = String(body.password ?? "");
  const email = String(body.email ?? "").trim().toLowerCase();

  if (!LIMITS.username.test(username)) return error("Username must be 3–20 letters, numbers, _ or .", 400);
  if (!name || name.length > LIMITS.nameMax) return error(`Name must be 1–${LIMITS.nameMax} characters`, 400);
  if (password.length < LIMITS.passwordMin || password.length > LIMITS.passwordMax)
    return error(`Password must be at least ${LIMITS.passwordMin} characters`, 400);

  // Email is optional: it can be added later under Me → Login, phone & email.
  if (email) {
    if (!/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(email)) return error("Enter a valid email address", 400);
    if (db.prepare("SELECT 1 FROM users WHERE email = ? COLLATE NOCASE").get(email)) return error("That email is already on an account", 409);
  }

  try {
    const user = createUser(username, name, await hashPassword(password));
    if (email) {
      try {
        setEmail(user.id, email);
      } catch (e) {
        if (!(e instanceof AccountError)) throw e;
      }
    }
    await startSession(user.id);
    track(user.id, "auth", "signup", null, { method: "password" });
    return json({ user }, 201);
  } catch (e) {
    if (String(e).includes("UNIQUE")) return error("That username is taken", 409);
    throw e;
  }
}
