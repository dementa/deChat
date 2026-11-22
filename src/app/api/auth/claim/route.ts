import { findUserForLogin, startSession, verifyPassword } from "@/server/auth";
import { claimOldAccount, LinkError } from "@/server/google";
import { error, json, readJson, withUser } from "@/server/http";

/** Body: { username, password } of the old account. See claimOldAccount. */
export async function POST(req: Request) {
  return withUser(async (me) => {
    const body = await readJson(req);
    const row = findUserForLogin(String(body.username ?? "").trim().replace(/^@/, ""));
    if (!row || row.id === me.id || !(await verifyPassword(String(body.password ?? ""), row.password_hash))) {
      return error("Wrong username or password", 401);
    }
    try {
      claimOldAccount(me.id, row.id);
    } catch (e) {
      if (e instanceof LinkError) return error(e.message, 409);
      throw e;
    }
    await startSession(row.id);
    return json({ ok: true });
  });
}
