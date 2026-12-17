import { track } from "@/server/analytics";
import { startSession } from "@/server/auth";
import { error, json, readJson } from "@/server/http";
import { resetPassword, ResetError } from "@/server/reset";
import { normalizePhone } from "@/lib/phone";

/**
 * Finish a password reset: verify the SMS code and set a new password, then sign in.
 * Body: { phone, country, code, password }.
 */
export async function POST(req: Request) {
  const body = await readJson(req);
  const phone = normalizePhone(String(body.phone ?? ""), String(body.country ?? ""));
  if (!phone) return error("Enter a valid phone number", 400);
  try {
    const user = await resetPassword(phone, String(body.code ?? ""), String(body.password ?? ""));
    await startSession(user.id);
    track(user.id, "auth", "reset_done");
    return json({ user: { id: user.id, username: user.username, name: user.name } });
  } catch (err) {
    if (err instanceof ResetError) return error(err.message, err.status);
    throw err;
  }
}
