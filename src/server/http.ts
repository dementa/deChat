import "server-only";
import { getCurrentUser } from "./auth";
import type { User } from "@/lib/types";

export const json = (data: unknown, status = 200) => Response.json(data, { status });
export const error = (message: string, status: number) => Response.json({ error: message }, { status });

/** Runs `fn` with the signed-in user, or answers 401. */
export async function withUser(fn: (user: User) => Promise<Response> | Response) {
  const user = await getCurrentUser();
  if (!user) return error("Not signed in", 401);
  return fn(user);
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}
