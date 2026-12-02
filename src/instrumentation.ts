import type { Instrumentation } from "next";

/** Every server error (pages, API routes, actions) goes on the admin dashboard. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { recordError } = await import("./server/analytics");
  const e = err instanceof Error ? err : new Error(String(err));
  const digest = typeof err === "object" && err && "digest" in err ? String((err as { digest: unknown }).digest) : "";
  const ua = request.headers["user-agent"];
  recordError({
    source: "server",
    message: `${e.message}${digest ? ` (digest ${digest})` : ""}`,
    stack: e.stack,
    route: `${request.method} ${context.routePath} · ${context.routeType}`,
    ua: Array.isArray(ua) ? ua[0] : ua,
  });
};

/** Runs once when the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startMaintenance } = await import("./server/maintenance");
  startMaintenance();
  // Finish movie uploads a restart interrupted; clear abandoned ones.
  const { sweepUploads } = await import("./server/movie-uploads");
  setTimeout(() => void sweepUploads().catch((e) => console.error("[movies] upload sweep failed:", e)), 3_000);
  // Delete stories whose 24 hours are up, every 10 minutes.
  const { sweepStories } = await import("./server/stories");
  const { sweepViewOnce } = await import("./server/files");
  const sweep = () => {
    void sweepStories().catch((e) => console.error("[stories] sweep failed:", e));
    void sweepViewOnce().catch((e) => console.error("[view once] sweep failed:", e));
  };
  setTimeout(sweep, 10_000);
  // AI stand-ins: answer for people who are away (in chats where they turned it on).
  const { startStandin } = await import("./server/standin");
  startStandin();
  // Disappearing messages: gone when their time is up (checked every minute).
  const { takeExpired, memberIds } = await import("./server/chat");
  const { deleteFileIfUnused } = await import("./server/files");
  const expire = async () => {
    const gone = takeExpired();
    const byChat = new Map<string, string[]>();
    for (const g of gone) byChat.set(g.conversation_id, [...(byChat.get(g.conversation_id) ?? []), g.id]);
    for (const [conversationId, ids] of byChat) hub.publish(memberIds(conversationId), { type: "messagesGone", conversationId, ids });
    for (const g of gone) if (g.file_id) await deleteFileIfUnused(g.file_id).catch(() => {});
  };
  setInterval(() => void expire().catch((e) => console.error("[disappearing] sweep failed:", e)), 60_000).unref?.();
  setInterval(sweep, 10 * 60_000).unref?.();
  // Deploys: close live streams on SIGTERM so the old server exits at once (it used to hang
  // ~90 s on open connections, and every message sent meanwhile failed).
  const { hub } = await import("./server/realtime");
  // Analytics & monitoring: health samples every minute, background-job errors, retention.
  const { startMonitoring } = await import("./server/analytics");
  startMonitoring(() => hub.onlineIds().length);
  process.once("SIGTERM", () => {
    console.log("[server] stopping: closing live connections");
    hub.shutdown();
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
