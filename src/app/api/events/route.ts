import { getCurrentUser } from "@/server/auth";
import { error } from "@/server/http";
import { hub } from "@/server/realtime";
import type { ServerEvent } from "@/lib/types";

/** Server-Sent Events stream: live messages, typing, presence and read receipts. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (chunk: string) => controller.enqueue(encoder.encode(chunk));
      const send = (event: ServerEvent) => write(`data: ${JSON.stringify(event)}\n\n`);

      write("retry: 2000\n\n");
      send(hub.hello(user.id));
      const disconnect = hub.connect(user.id, send, () => cleanup());
      // Keeps proxies/tunnels from closing an idle connection.
      const ping = setInterval(() => {
        try {
          // A named event (not a comment) so the browser can tell the stream is alive.
          write("event: ping\ndata: 1\n\n");
        } catch {
          cleanup();
        }
      }, 20_000);

      let done = false;
      cleanup = () => {
        if (done) return;
        done = true;
        clearInterval(ping);
        disconnect();
        try {
          controller.close();
        } catch {}
      };
      req.signal.addEventListener("abort", cleanup);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
