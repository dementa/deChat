import { headers } from "next/headers";
import { getCurrentUser } from "@/server/auth";
import { deviceOf, recordError, recordVital, track } from "@/server/analytics";

/**
 * What people's browsers report (batched, sent with sendBeacon):
 *   { items: [
 *     { t: "error", message, stack?, route? }
 *     { t: "vital", name: "LCP" | "INP" | "CLS" | "FCP" | "TTFB", value, rating, route? }
 *     { t: "open", standalone: boolean }            — the app was opened (installed app or browser)
 *   ] }
 * Anonymous reports (e.g. the login page) are accepted; a busy sender is cut off.
 */

const VITALS = new Set(["LCP", "INP", "CLS", "FCP", "TTFB"]);
const RATINGS = new Set(["good", "needs-improvement", "poor"]);
const budget = new Map<string, { at: number; n: number }>();

/** Errors that aren't ours: browser extensions, cross-origin scripts, benign browser noise. */
const NOISE = /ResizeObserver loop|chrome-extension:|moz-extension:|safari-extension:|^Script error\.?$|AbortError|The play\(\) request was interrupted|NotAllowedError: play\(\)/i;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : null);

export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 64_000) return new Response(null, { status: 413 });
  let items: unknown[] = [];
  try {
    const body = JSON.parse(raw) as { items?: unknown };
    items = Array.isArray(body.items) ? body.items.slice(0, 40) : [];
  } catch {
    return new Response(null, { status: 400 });
  }
  const user = await getCurrentUser();
  const h = await headers();
  const ua = h.get("user-agent");
  const key = user?.id ?? h.get("x-forwarded-for")?.split(",")[0].trim() ?? "anon";
  const now = Date.now();
  const b = budget.get(key);
  const slot = !b || now - b.at > 60_000 ? { at: now, n: 0 } : b;
  budget.set(key, slot);
  if (budget.size > 5000) budget.clear();

  for (const it of items) {
    if (!it || typeof it !== "object" || ++slot.n > 60) break;
    const x = it as Record<string, unknown>;
    if (x.t === "error") {
      const message = str(x.message, 1000);
      if (!message || NOISE.test(message) || NOISE.test(String(x.stack ?? ""))) continue;
      recordError({ source: "client", message, stack: str(x.stack, 4000), route: str(x.route, 300), userId: user?.id ?? null, ua });
    } else if (x.t === "vital") {
      const name = str(x.name, 10);
      const value = Number(x.value);
      const rating = str(x.rating, 20);
      if (!name || !VITALS.has(name) || !Number.isFinite(value) || value < 0 || !rating || !RATINGS.has(rating)) continue;
      recordVital({ name, value, rating, route: str(x.route, 200), device: deviceOf(ua) });
    } else if (x.t === "open" && user) {
      track(user.id, "app", "open", null, { standalone: x.standalone ? 1 : 0, device: deviceOf(ua) });
    }
  }
  return new Response(null, { status: 204 });
}
