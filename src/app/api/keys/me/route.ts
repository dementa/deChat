import { error, json, readJson, withUser } from "@/server/http";
import { KeyError, myKeyState, setupKeys } from "@/server/e2e";

/** Is encryption set up for me, and how to derive my PIN key (salt, iterations). */
export async function GET() {
  return withUser((user) => json(myKeyState(user.id)));
}

/**
 * Set up encryption: my public key and my private key locked with my PIN.
 * Body: { publicKey, salt, iterations, backup, backupIv, proof, reset? } (reset: forgot my PIN).
 */
export async function PUT(req: Request) {
  return withUser(async (user) => {
    try {
      setupKeys(user.id, (await readJson(req)) as Parameters<typeof setupKeys>[1]);
      return json(myKeyState(user.id));
    } catch (e) {
      if (e instanceof KeyError) return error(e.message, e.status);
      throw e;
    }
  });
}
