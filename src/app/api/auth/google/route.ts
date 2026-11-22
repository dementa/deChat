import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { authorizeUrl, googleConfigured, newOAuthState, OAUTH_COOKIE } from "@/server/google";

/** Starts "Continue with Google". ?add=<username> keeps an invite; ?link=1 connects Google to the signed-in account. */
export async function GET(req: Request) {
  await connection(); // fresh state per visit; never prerender
  if (!googleConfigured()) return new Response(null, { status: 303, headers: { Location: "/login?error=google_off" } });
  const params = new URL(req.url).searchParams;
  const add = (params.get("add") ?? "").slice(0, 40);
  const link = params.get("link") === "1" && !!(await getCurrentUser());
  const s = newOAuthState(add, link);
  (await cookies()).set(OAUTH_COOKIE, JSON.stringify(s), {
    httpOnly: true,
    sameSite: "lax", // sent on Google's top-level redirect back to us
    secure: (await headers()).get("x-forwarded-proto") === "https",
    path: "/api/auth/google",
    maxAge: 600,
  });
  return new Response(null, { status: 303, headers: { Location: authorizeUrl(req, s) } });
}
