import "server-only";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { db } from "./db";
import { sendSms, SmsError } from "./sms";

/**
 * Private account details (never shown to other people): email and verified phone.
 *
 * Phone verification: at most ONE text message per phone number per 24 hours, and
 * that code stays valid for the 24 hours. Asking again in that time sends nothing.
 */
export const CODE_TTL_MS = 24 * 3600_000;
const MAX_ATTEMPTS = 8;
/** Different numbers one account may text in 24 hours (stops using us to spam strangers). */
const MAX_NUMBERS_PER_USER = 3;

export class AccountError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export type Account = { email: string | null; phone: string | null; google: boolean; password: boolean };

export function getAccount(userId: string): Account {
  const r = db.prepare("SELECT email, phone, google_sub, password_hash FROM users WHERE id = ?").get(userId) as
    | { email: string | null; phone: string | null; google_sub: string | null; password_hash: string | null }
    | undefined;
  return { email: r?.email ?? null, phone: r?.phone ?? null, google: !!r?.google_sub, password: !!r?.password_hash };
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

export function setEmail(userId: string, input: unknown) {
  const email = String(input ?? "").trim().toLowerCase();
  if (!email) {
    db.prepare("UPDATE users SET email = NULL WHERE id = ?").run(userId);
    return getAccount(userId);
  }
  if (!EMAIL.test(email) || email.length > 254) throw new AccountError("That email address doesn't look right");
  const taken = db.prepare("SELECT 1 FROM users WHERE email = ? COLLATE NOCASE AND id != ?").get(email, userId);
  if (taken) throw new AccountError("That email is already on another account", 409);
  db.prepare("UPDATE users SET email = ? WHERE id = ?").run(email, userId);
  return getAccount(userId);
}

const hashCode = (phone: string, code: string) =>
  createHash("sha256").update(`${phone}:${code}:${process.env.DECHAT_CODE_PEPPER ?? "dechat"}`).digest("hex");

type CodeRow = { phone: string; user_id: string; code_hash: string; sent_at: number; attempts: number; used_at: number | null };

/**
 * Text a 6-digit code to `phone` for this user, unless one was already sent to that
 * number in the last 24 hours. Returns when the current code expires and whether an SMS went out now.
 */
export async function requestPhoneCode(
  userId: string,
  phone: string,
): Promise<{ sent: boolean; expiresAt: number; verified?: boolean }> {
  const owner = db.prepare("SELECT id FROM users WHERE phone = ?").get(phone) as { id: string } | undefined;
  if (owner?.id === userId) throw new AccountError("This number is already verified on your account");
  if (owner) throw new AccountError("That number is already on another account", 409);

  const now = Date.now();
  const existing = db.prepare("SELECT * FROM phone_codes WHERE phone = ?").get(phone) as CodeRow | undefined;
  if (existing && now - existing.sent_at < CODE_TTL_MS) {
    const expiresAt = existing.sent_at + CODE_TTL_MS;
    if (existing.user_id !== userId) {
      throw new AccountError("A code was already sent to this number today. Try again tomorrow.", 429);
    }
    // Verified this number earlier today (then removed it): no need for another text.
    if (existing.used_at) {
      db.prepare("UPDATE users SET phone = ? WHERE id = ?").run(phone, userId);
      return { sent: false, expiresAt, verified: true };
    }
    return { sent: false, expiresAt };
  }

  const recent = db
    .prepare("SELECT COUNT(*) AS n FROM phone_codes WHERE user_id = ? AND sent_at > ? AND phone != ?")
    .get(userId, now - CODE_TTL_MS, phone) as { n: number };
  if (recent.n >= MAX_NUMBERS_PER_USER) throw new AccountError("You've tried too many numbers today. Try again tomorrow.", 429);

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  db.prepare(
    `INSERT INTO phone_codes (phone, user_id, code_hash, sent_at, attempts, used_at) VALUES (?, ?, ?, ?, 0, NULL)
     ON CONFLICT(phone) DO UPDATE SET user_id = excluded.user_id, code_hash = excluded.code_hash,
       sent_at = excluded.sent_at, attempts = 0, used_at = NULL`,
  ).run(phone, userId, hashCode(phone, code), now);
  try {
    await sendSms(phone, `Your deChat code is ${code}. It works for 24 hours. Don't share it with anyone.`);
  } catch (err) {
    // Nothing went out: don't hold the number for 24 hours.
    db.prepare("DELETE FROM phone_codes WHERE phone = ? AND sent_at = ?").run(phone, now);
    if (err instanceof SmsError) throw new AccountError(err.message, 502);
    throw err;
  }
  return { sent: true, expiresAt: now + CODE_TTL_MS };
}

/** Check the code; on success the number becomes this account's verified phone. */
export function verifyPhoneCode(userId: string, phone: string, code: string): Account {
  const row = db.prepare("SELECT * FROM phone_codes WHERE phone = ?").get(phone) as CodeRow | undefined;
  const now = Date.now();
  if (!row || row.user_id !== userId || now - row.sent_at >= CODE_TTL_MS) {
    throw new AccountError("No code is waiting for this number. Ask for a new one.");
  }
  if (row.used_at) throw new AccountError("That code was already used");
  if (row.attempts >= MAX_ATTEMPTS) throw new AccountError("Too many wrong tries. You can get a new code 24 hours after the last one.", 429);
  const given = hashCode(phone, code.replace(/\D/g, ""));
  const ok = given.length === row.code_hash.length && timingSafeEqual(Buffer.from(given), Buffer.from(row.code_hash));
  if (!ok) {
    db.prepare("UPDATE phone_codes SET attempts = attempts + 1 WHERE phone = ?").run(phone);
    const left = MAX_ATTEMPTS - row.attempts - 1;
    throw new AccountError(left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "That code isn't right.");
  }
  const owner = db.prepare("SELECT id FROM users WHERE phone = ?").get(phone) as { id: string } | undefined;
  if (owner && owner.id !== userId) throw new AccountError("That number is already on another account", 409);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE users SET phone = ? WHERE id = ?").run(phone, userId);
    db.prepare("UPDATE phone_codes SET used_at = ? WHERE phone = ?").run(now, phone);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return getAccount(userId);
}

export function removePhone(userId: string) {
  db.prepare("UPDATE users SET phone = NULL WHERE id = ?").run(userId);
  return getAccount(userId);
}
