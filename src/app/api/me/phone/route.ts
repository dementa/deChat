import { AccountError, getAccount, removePhone, requestPhoneCode } from "@/server/account";
import { error, json, readJson, withUser } from "@/server/http";
import { normalizePhone } from "@/lib/phone";

/** Text me a code for this number. Body: { phone, country } (country code for local numbers). */
export async function POST(req: Request) {
  return withUser(async (user) => {
    const body = await readJson(req);
    const phone = normalizePhone(String(body.phone ?? ""), String(body.country ?? ""));
    if (!phone) return error("Enter a valid phone number", 400);
    try {
      const result = await requestPhoneCode(user.id, phone);
      return json({ phone, ...result, account: getAccount(user.id) });
    } catch (err) {
      if (err instanceof AccountError) return error(err.message, err.status);
      throw err;
    }
  });
}

/** Remove my phone number (people can no longer find me by it). */
export async function DELETE() {
  return withUser((user) => json({ account: removePhone(user.id) }));
}
