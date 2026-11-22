import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { db } from "./db";
import { LIMITS } from "@/lib/types";

/**
 * "Continue with Google" (OpenID Connect, authorization-code flow with PKCE).
 * Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET; the redirect URI registered with
 * Google is <origin>/api/auth/google/callback.
 */
export const OAUTH_COOKIE = "dechat_oauth";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

/** Public origin, e.g. https://chat.dementa.space (nginx sets the forwarded headers). */
export function publicOrigin(req: Request) {
  if (process.env.DECHAT_PUBLIC_URL) return process.env.DECHAT_PUBLIC_URL.replace(/\/$/, "");
  const url = new URL(req.url);
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  return `${proto}://${host}`;
}

export const redirectUri = (req: Request) => `${publicOrigin(req)}/api/auth/google/callback`;

export type OAuthState = { state: string; verifier: string; nonce: string; add: string; link: boolean };

export function newOAuthState(add: string, link: boolean): OAuthState {
  const r = () => randomBytes(24).toString("base64url");
  return { state: r(), verifier: r() + r(), nonce: r(), add, link };
}

export function authorizeUrl(req: Request, s: OAuthState) {
  const challenge = createHash("sha256").update(s.verifier).digest("base64url");
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(req),
    response_type: "code",
    scope: "openid email profile",
    state: s.state,
    nonce: s.nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export type GoogleProfile = { sub: string; email: string; name: string };

/**
 * Swap the code for an ID token. The token comes straight from Google over TLS, so
 * (per OIDC Core 3.1.3.7) its claims are checked rather than its signature.
 */
export async function exchangeCode(req: Request, code: string, s: OAuthState): Promise<GoogleProfile> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(req),
      grant_type: "authorization_code",
      code_verifier: s.verifier,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => null)) as { id_token?: string; error?: string } | null;
  if (!res.ok || !body?.id_token) throw new Error(`Google token exchange failed: ${body?.error ?? res.status}`);

  const claims = JSON.parse(Buffer.from(body.id_token.split(".")[1] ?? "", "base64url").toString("utf8"));
  if (!ISSUERS.includes(claims.iss)) throw new Error("Bad issuer");
  if (claims.aud !== process.env.GOOGLE_CLIENT_ID) throw new Error("Bad audience");
  if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now() - 60_000) throw new Error("Expired token");
  if (claims.nonce !== s.nonce) throw new Error("Bad nonce");
  if (!claims.sub) throw new Error("No subject");
  if (!claims.email || claims.email_verified !== true) throw new Error("Google account email isn't verified");
  return {
    sub: String(claims.sub),
    email: String(claims.email).toLowerCase(),
    name: String(claims.name || claims.given_name || claims.email.split("@")[0]).trim().slice(0, LIMITS.nameMax),
  };
}

export class LinkError extends Error {}

/** Link this Google account to a signed-in user (from settings). */
export function linkGoogle(userId: string, g: GoogleProfile) {
  const owner = db.prepare("SELECT id FROM users WHERE google_sub = ?").get(g.sub) as { id: string } | undefined;
  if (owner && owner.id !== userId) throw new LinkError("That Google account is already used by another deChat account");
  db.prepare("UPDATE users SET google_sub = ? WHERE id = ?").run(g.sub, userId);
  // Fill in the email if this account has none and nobody else uses it.
  db.prepare(
    "UPDATE users SET email = ? WHERE id = ? AND email IS NULL AND NOT EXISTS (SELECT 1 FROM users WHERE email = ? COLLATE NOCASE)",
  ).run(g.email, userId, g.email);
}

/**
 * Find or create the deChat account for this Google login:
 * 1. already linked by Google ID; 2. an existing account with the same email (linked now);
 * 3. otherwise a new account with a username made from the email.
 */
export function userForGoogle(g: GoogleProfile): { id: string; created: boolean } {
  const linked = db.prepare("SELECT id FROM users WHERE google_sub = ?").get(g.sub) as { id: string } | undefined;
  if (linked) return { id: linked.id, created: false };

  const byEmail = db.prepare("SELECT id FROM users WHERE email = ? COLLATE NOCASE AND google_sub IS NULL").get(g.email) as
    | { id: string }
    | undefined;
  if (byEmail) {
    // Emails were never verified at sign-up, so whoever proves they own it via Google
    // takes the account over: retire the old password and sign out other devices.
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("UPDATE users SET google_sub = ?, password_hash = '' WHERE id = ?").run(g.sub, byEmail.id);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(byEmail.id);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { id: byEmail.id, created: false };
  }

  const id = randomUUID();
  db.prepare(
    "INSERT INTO users (id, username, name, password_hash, created_at, email, google_sub) VALUES (?, ?, ?, '', ?, ?, ?)",
  ).run(id, freeUsername(g.email), g.name || "deChat user", Date.now(), g.email, g.sub);
  return { id, created: true };
}

function freeUsername(email: string) {
  let base = email.split("@")[0].toLowerCase().replace(/[^a-z0-9_.]/g, "").replace(/^\.+|\.+$/g, "").slice(0, 16);
  if (base.length < 3) base = `user${base}`;
  const taken = (u: string) => !!db.prepare("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE").get(u);
  if (!taken(base) && LIMITS.username.test(base)) return base;
  for (let i = 0; i < 50; i++) {
    const u = `${base}${Math.floor(Math.random() * 9000) + 1000}`;
    if (!taken(u)) return u;
  }
  return `user${randomBytes(6).toString("hex")}`;
}

/**
 * Someone tapped Google but landed in a brand-new account (their old one had no or a
 * different email). With the old username + password, move the Google login onto the
 * old account and delete the empty new one. Returns the old account's id.
 */
export function claimOldAccount(newUserId: string, oldUserId: string) {
  const fresh = db
    .prepare(
      `SELECT google_sub, email, created_at FROM users WHERE id = ? AND google_sub IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM messages WHERE sender_id = users.id)`,
    )
    .get(newUserId) as { google_sub: string; email: string | null; created_at: number } | undefined;
  if (!fresh || Date.now() - fresh.created_at > 7 * 86_400_000) {
    throw new LinkError("This account is already in use, so it can't be merged. Connect Google from your old account instead.");
  }
  const old = db.prepare("SELECT google_sub FROM users WHERE id = ?").get(oldUserId) as { google_sub: string | null } | undefined;
  if (!old) throw new LinkError("Wrong username or password");
  if (old.google_sub) throw new LinkError("That account is already connected to a Google account");
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM users WHERE id = ?").run(newUserId); // cascades its sessions etc.
    db.prepare("UPDATE users SET google_sub = ? WHERE id = ?").run(fresh.google_sub, oldUserId);
    if (fresh.email) {
      db.prepare(
        "UPDATE users SET email = ? WHERE id = ? AND email IS NULL AND NOT EXISTS (SELECT 1 FROM users WHERE email = ? COLLATE NOCASE)",
      ).run(fresh.email, oldUserId, fresh.email);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
