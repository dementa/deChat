import { track } from "@/server/analytics";
import { error, json, readJson } from "@/server/http";
import { requestReset, ResetError } from "@/server/reset";
import { normalizePhone } from "@/lib/phone";

/**
 * Start a password reset: text a code to the phone on the account.
 * Body: { phone, country } (country code for local numbers).
 * Always answers the same way, so it never reveals which numbers have accounts.
 */
export async function POST(req: Request) {
  const body = await readJson(req);
  const phone = normalizePhone(String(body.phone ?? ""), String(body.country ?? ""));
  if (!phone) return error("Enter a valid phone number", 400);
  try {
    await requestReset(phone);
    track(null, "auth", "reset_requested");
    return json({ ok: true });
  } catch (err) {
    if (err instanceof ResetError) return error(err.message, err.status);
    throw err;
  }
}
