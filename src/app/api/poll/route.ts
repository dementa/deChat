import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { error, json } from "@/server/http";
import { hub } from "@/server/realtime";

/** Long-poll fallback for live updates (used when an SSE stream is buffered by a proxy). */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  const cursor = Number(req.nextUrl.searchParams.get("cursor") ?? 0) || 0;
  const result = await hub.poll(user.id, cursor, req.signal);
  return json(result);
}
