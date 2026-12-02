import { flushNow, report, routeOf } from "./lib/telemetry";

// Errors in people's browsers → the admin dashboard.
window.addEventListener("error", (e) => {
  const err = e.error as Error | undefined;
  report({ t: "error", message: err?.message || e.message || "Error", stack: err?.stack, route: routeOf() });
});
window.addEventListener("unhandledrejection", (e) => {
  const r = e.reason as Error | string | undefined;
  const message = typeof r === "string" ? r : r?.message || "Unhandled promise rejection";
  report({ t: "error", message, stack: typeof r === "object" ? r?.stack : undefined, route: routeOf() });
});

// Opened as the installed app or in the browser?
report({
  t: "open",
  standalone: window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
});

// Send what's queued before the page goes away.
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flushNow());
