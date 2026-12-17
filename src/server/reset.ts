import "server-only";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { db } from "./db";
import { hashPassword } from "./auth";
import { sendSms, SmsError } from "./sms";
import { maskPhone } from "@/lib/phone";
import { LIMITS } from "@/lib/types";

/**
 * Forgot-password by SMS. The login password is only an authentication secret — it does
 * not protect the end-to-end key (that's locked with the PIN), so resetting it keeps all
 * messages intact. Identity is proved by a code texted to the phone already on the account.
 *
 * A code is valid for 24 hours, and only one is sent per account in that window (matches the
 * phone-verification SMS policy). Codes live in `password_resets`, keyed by user.
 */
const CODE_TTL_MS = 24 * 3600_000;
const MAX_ATTEMPTS = 8;

export class ResetError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const hashCode = (phone: string, code: string) =>
  createHash("sha256").update(`${phone}:${code}:${process.env.DECHAT_CODE_PEPPER ?? "dechat"}`).digest("hex");

type ResetRow = { user_id: string; phone: string; code_hash: string; sent_at: number; attempts: number; used_at: number | null };

/**
 * Text a reset code to the phone on the matching account. To avoid revealing which numbers
 * have accounts, the caller answers the same way whether or not one was found — this returns
 * the detail only for the server's own use.
 */
export async function requestReset(phone: string): Promise<{ sent: boolean; maskedPhone: string | null }> {
  const user = db.prepare("SELECT id FROM users WHERE phone = ?").get(phone) as { id: string } | undefined;
  if (!user) return { sent: false, maskedPhone: null };

  const now = Date.now();
  const existing = db.prepare("SELECT * FROM password_resets WHERE user_id = ?").get(user.id) as ResetRow | undefined;
  // A fresh, unused code is already on its way — don't text again.
  if (existing && !existing.used_at && now - existing.sent_at < CODE_TTL_MS) {
    return { sent: false, maskedPhone: maskPhone(phone) };
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  db.prepare(
    `INSERT INTO password_resets (user_id, phone, code_hash, sent_at, attempts, used_at) VALUES (?, ?, ?, ?, 0, NULL)
     ON CONFLICT(user_id) DO UPDATE SET phone = excluded.phone, code_hash = excluded.code_hash,
       sent_at = excluded.sent_at, attempts = 0, used_at = NULL`,
  ).run(user.id, phone, hashCode(phone, code), now);
  try {
    await sendSms(phone, `Your deChat password reset code is ${code}. It works for 24 hours. Don't share it with anyone.`);
  } catch (err) {
    // Nothing went out: clear the code so a retry isn't blocked for 24 hours.
    db.prepare("DELETE FROM password_resets WHERE user_id = ? AND sent_at = ?").run(user.id, now);
    if (err instanceof SmsError) throw new ResetError(err.message, 502);
    throw err;
  }
  return { sent: true, maskedPhone: maskPhone(phone) };
}

/** Check the code and set a new password. Returns the user so the route can start a session. */
export async function resetPassword(
  phone: string,
  code: string,
  password: string,
): Promise<{ id: string; username: string; name: string }> {
  if (password.length < LIMITS.passwordMin || password.length > LIMITS.passwordMax)
    throw new ResetError(`Password must be at least ${LIMITS.passwordMin} characters`);

  const user = db.prepare("SELECT id, username, name FROM users WHERE phone = ?").get(phone) as
    | { id: string; username: string; name: string }
    | undefined;
  const row = user ? (db.prepare("SELECT * FROM password_resets WHERE user_id = ?").get(user.id) as ResetRow | undefined) : undefined;
  const now = Date.now();
  if (!user || !row || row.phone !== phone || now - row.sent_at >= CODE_TTL_MS)
    throw new ResetError("No reset code is waiting for this number. Ask for a new one.");
  if (row.used_at) throw new ResetError("That code was already used");
  if (row.attempts >= MAX_ATTEMPTS)
    throw new ResetError("Too many wrong tries. You can get a new code 24 hours after the last one.", 429);

  const given = hashCode(phone, code.replace(/\D/g, ""));
  const ok = given.length === row.code_hash.length && timingSafeEqual(Buffer.from(given), Buffer.from(row.code_hash));
  if (!ok) {
    db.prepare("UPDATE password_resets SET attempts = attempts + 1 WHERE user_id = ?").run(user.id);
    const left = MAX_ATTEMPTS - row.attempts - 1;
    throw new ResetError(left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "That code isn't right.");
  }

  const newHash = await hashPassword(password);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(newHash, user.id);
    db.prepare("UPDATE password_resets SET used_at = ? WHERE user_id = ?").run(now, user.id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return user;
}
