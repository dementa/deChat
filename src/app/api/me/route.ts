import { AccountError, getAccount, setEmail } from "@/server/account";
import { error, json, readJson, withUser } from "@/server/http";
import { ProfileError, updateProfile } from "@/server/profile";

/** Me, plus my private account details (email, verified phone). */
export async function GET() {
  return withUser((user) => json({ user, account: getAccount(user.id) }));
}

/** Body: { name?, username?, email? } */
export async function PATCH(req: Request) {
  return withUser(async (user) => {
    const body = await readJson(req);
    try {
      const updated = updateProfile(user.id, { name: body.name, username: body.username });
      const account = body.email !== undefined ? setEmail(user.id, body.email) : getAccount(user.id);
      return json({ user: updated, account });
    } catch (err) {
      if (err instanceof ProfileError || err instanceof AccountError) return error(err.message, err.status);
      throw err;
    }
  });
}
