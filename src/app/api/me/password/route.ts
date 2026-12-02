import { getAccount } from "@/server/account";
import { hashPassword, verifyPassword } from "@/server/auth";
import { db } from "@/server/db";
import { error, json, readJson, withUser } from "@/server/http";
import { LIMITS } from "@/lib/types";

/**
 * Set or change the password used with "Log in with username".
 * Body: { password, current? }. `current` is required when the account already has one.
 */
export async function PUT(req: Request) {
  return withUser(async (me) => {
    const body = await readJson(req);
    const password = String(body.password ?? "");
    if (password.length < LIMITS.passwordMin || password.length > LIMITS.passwordMax)
      return error(`Password must be at least ${LIMITS.passwordMin} characters`, 400);

    const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(me.id) as { password_hash: string } | undefined;
    if (row?.password_hash && !(await verifyPassword(String(body.current ?? ""), row.password_hash))) {
      return error("Your current password is wrong", 403);
    }
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(await hashPassword(password), me.id);
    return json({ account: getAccount(me.id) });
  });
}
