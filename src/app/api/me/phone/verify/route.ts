import { AccountError, verifyPhoneCode } from "@/server/account";
import { error, json, readJson, withUser } from "@/server/http";
import { normalizePhone } from "@/lib/phone";

/** Body: { phone, code } — phone as returned when the code was sent. */
export async function POST(req: Request) {
  return withUser(async (user) => {
    const body = await readJson(req);
    const phone = normalizePhone(String(body.phone ?? ""));
    const code = String(body.code ?? "").replace(/\D/g, "");
    if (!phone || code.length !== 6) return error("Enter the 6-digit code", 400);
    try {
      return json({ account: verifyPhoneCode(user.id, phone, code) });
    } catch (err) {
      if (err instanceof AccountError) return error(err.message, err.status);
      throw err;
    }
  });
}
