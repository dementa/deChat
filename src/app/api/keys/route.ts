import { json, withUser } from "@/server/http";
import { publicKeys } from "@/server/e2e";

/** Public keys (newest first) for ?ids=a,b,c. Public keys aren't secret. */
export async function GET(req: Request) {
  return withUser(() => {
    const ids = (new URL(req.url).searchParams.get("ids") ?? "").split(",").filter(Boolean).slice(0, 200);
    return json({ keys: publicKeys(ids) });
  });
}
