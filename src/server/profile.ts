import "server-only";
import { mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { remove, store } from "./blobs";
import { circleIds } from "./circle";
import { DATA_DIR, db } from "./db";
import { hub } from "./realtime";
import { LIMITS, type User } from "@/lib/types";

/** Profile photos: one 512×512 JPEG per user at DATA_DIR/avatars/<userId>.jpg. */
const AVATAR_DIR = path.join(/*turbopackIgnore: true*/ DATA_DIR, "avatars");
mkdirSync(AVATAR_DIR, { recursive: true });
export const avatarPath = (userId: string) => path.join(AVATAR_DIR, `${userId}.jpg`);

export class ProfileError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export function getUser(userId: string) {
  return (db.prepare("SELECT id, username, name, avatar FROM users WHERE id = ?").get(userId) as User | undefined) ?? null;
}

/** Tell me (other tabs/devices) and my circle that my profile changed. */
function announce(user: User) {
  hub.publish([user.id, ...circleIds(user.id)], { type: "user", user });
}

export function updateProfile(userId: string, patch: { name?: unknown; username?: unknown }) {
  const sets: string[] = [];
  const args: string[] = [];
  if (patch.name !== undefined) {
    const name = String(patch.name).replace(/\s+/g, " ").trim();
    if (!name) throw new ProfileError("Name can't be empty");
    if (name.length > LIMITS.nameMax) throw new ProfileError(`Name can be up to ${LIMITS.nameMax} characters`);
    sets.push("name = ?");
    args.push(name);
  }
  if (patch.username !== undefined) {
    const username = String(patch.username).trim().replace(/^@/, "");
    if (!LIMITS.username.test(username)) throw new ProfileError("Username must be 3–20 letters, numbers, _ or .");
    const taken = db.prepare("SELECT 1 FROM users WHERE username = ? AND id != ?").get(username, userId);
    if (taken) throw new ProfileError("That username is taken", 409);
    sets.push("username = ?");
    args.push(username);
  }
  if (sets.length) db.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`).run(...args, userId);
  const user = getUser(userId)!;
  if (sets.length) announce(user);
  return user;
}

const JPEG = [0xff, 0xd8, 0xff];

export async function setAvatar(userId: string, bytes: Uint8Array) {
  if (bytes.length > LIMITS.avatarMax) throw new ProfileError("Photo is too large", 413);
  // The app crops to a JPEG before uploading; accept nothing else.
  if (!JPEG.every((b, i) => bytes[i] === b)) throw new ProfileError("Photo must be a JPEG");
  await writeFile(avatarPath(userId), bytes);
  void store(`avatars/${userId}.jpg`, "image/jpeg");
  db.prepare("UPDATE users SET avatar = ? WHERE id = ?").run(Date.now(), userId);
  const user = getUser(userId)!;
  announce(user);
  return user;
}

export async function removeAvatar(userId: string) {
  await remove(`avatars/${userId}.jpg`);
  db.prepare("UPDATE users SET avatar = NULL WHERE id = ?").run(userId);
  const user = getUser(userId)!;
  announce(user);
  return user;
}
