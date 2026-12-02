import { json, readJson, withUser } from "@/server/http";
import { KeyError, restoreBackup } from "@/server/e2e";

/** Body: { proof } from my PIN. Returns my locked backup (opened on the phone with the PIN). */
export async function POST(req: Request) {
  return withUser(async (user) => {
    try {
      return json(restoreBackup(user.id, (await readJson(req)).proof));
    } catch (e) {
      if (e instanceof KeyError) return json({ error: e.message, ...e.extra }, e.status);
      throw e;
    }
  });
}
