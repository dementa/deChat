import "server-only";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { db } from "./db";
import { touch } from "./analytics";
import type { User } from "@/lib/types";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const SESSION_COOKIE = "dechat_session";
const SESSION_DAYS = 30;

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [scheme, saltB64, keyB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64");
  const actual = await scryptAsync(password, Buffer.from(saltB64, "base64"), expected.length);
  return timingSafeEqual(actual, expected);
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Creates a session and sets the cookie. Only the token's hash is stored. */
export async function startSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expires = Date.now() + SESSION_DAYS * 86_400_000;
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(sha256(token), userId, expires);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    // Secure when the visitor is on HTTPS (nginx sets X-Forwarded-Proto)
    secure: (await headers()).get("x-forwarded-proto") === "https",
    path: "/",
    expires: new Date(expires),
  });
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
  jar.delete(SESSION_COOKIE);
}

export async function getCurrentUser(): Promise<User | null> {
  await connection(); // per-request: reads the clock and the session table
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.name, u.avatar FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(sha256(token), Date.now()) as User | undefined;
  if (row) touch(row.id, (await headers()).get("user-agent"));
  // node:sqlite rows have a null prototype; copy into a plain object for Client Components.
  return row ? { id: row.id, username: row.username, name: row.name, avatar: row.avatar ?? null } : null;
}

export function createUser(username: string, name: string, passwordHash: string): User {
  const id = randomUUID();
  db.prepare("INSERT INTO users (id, username, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(
    id,
    username,
    name,
    passwordHash,
    Date.now(),
  );
  return { id, username, name };
}

export function findUserForLogin(username: string) {
  return db.prepare("SELECT id, username, name, password_hash FROM users WHERE username = ?").get(username) as
    | (User & { password_hash: string })
    | undefined;
}
