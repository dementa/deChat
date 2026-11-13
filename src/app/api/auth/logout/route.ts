import { endSession } from "@/server/auth";

export async function POST() {
  await endSession();
  return new Response(null, { status: 204 });
}

/** Clears a stale/expired session cookie and sends the browser to the login page. */
export async function GET() {
  await endSession();
  // Relative Location so it works behind tunnels/proxies regardless of Host.
  return new Response(null, { status: 303, headers: { Location: "/login" } });
}
