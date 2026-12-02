/**
 * Browser → /api/telemetry: errors, Core Web Vitals and app opens, batched and sent with
 * sendBeacon (survives the page closing). Never sends message content.
 */

type Item =
  | { t: "error"; message: string; stack?: string; route?: string }
  | { t: "vital"; name: string; value: number; rating: string; route?: string }
  | { t: "open"; standalone: boolean };

const queue: Item[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
const seen = new Set<string>();

/** Route pattern without ids, so /c/8f3…/duet and /c/1a2…/duet group together. */
export const routeOf = (p = location.pathname) =>
  p.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id").replace(/\/\d+(?=\/|$)/g, "/:n");

function flush() {
  timer = undefined;
  if (!queue.length) return;
  const body = JSON.stringify({ items: queue.splice(0, 40) });
  const ok = typeof navigator !== "undefined" && navigator.sendBeacon?.("/api/telemetry", new Blob([body], { type: "application/json" }));
  if (!ok) fetch("/api/telemetry", { method: "POST", body, keepalive: true, headers: { "Content-Type": "application/json" } }).catch(() => {});
  if (queue.length) timer = setTimeout(flush, 2000);
}

export function report(item: Item) {
  if (item.t === "error") {
    // The same error over and over in one visit is one report.
    const k = `${item.message}|${item.stack?.split("\n")[1] ?? ""}`;
    if (seen.has(k) || seen.size > 50) return;
    seen.add(k);
  }
  queue.push(item);
  if (queue.length >= 20) flush();
  else timer ??= setTimeout(flush, 4000);
}

export function flushNow() {
  if (timer) clearTimeout(timer);
  flush();
}
