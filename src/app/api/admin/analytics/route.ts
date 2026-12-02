import { getCurrentUser } from "@/server/auth";
import { isDechatAdmin } from "@/server/stories";
import { error } from "@/server/http";
import { RANGES, report, type RangeKey } from "@/server/analytics";
import { hub } from "@/server/realtime";

const cache = new Map<string, { at: number; body: unknown }>();

/** GET ?range=24h|7d|30d|90d → the full admin report. Admins only; never cached. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  if (!isDechatAdmin(user)) return error("Admins only", 403);
  const r = new URL(req.url).searchParams.get("range") ?? "7d";
  const range = (r in RANGES ? r : "7d") as RangeKey;
  // Several admins on "Live" share one computation per range for 15 s.
  const hit = cache.get(range);
  if (hit && Date.now() - hit.at < 15_000) return Response.json(hit.body, { headers: { "Cache-Control": "no-store" } });
  const started = performance.now();
  const data = await report(range, hub.onlineIds());
  const body = { ...data, tookMs: Math.round(performance.now() - started) };
  cache.set(range, { at: Date.now(), body });
  return Response.json(
    body,
    { headers: { "Cache-Control": "no-store" } },
  );
}
