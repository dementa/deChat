import { error, json, readJson, withUser } from "@/server/http";
import { changePin, KeyError } from "@/server/e2e";

/** Change my PIN. Body: { oldProof, salt, iterations, backup, backupIv, proof }. */
export async function PUT(req: Request) {
  return withUser(async (user) => {
    const body = await readJson(req);
    try {
      changePin(user.id, body.oldProof, body as Parameters<typeof changePin>[2]);
      return json({ ok: true });
    } catch (e) {
      if (e instanceof KeyError) return error(e.message, e.status);
      throw e;
    }
  });
}
