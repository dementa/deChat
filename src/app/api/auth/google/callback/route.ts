import { track } from "@/server/analytics";
import { cookies } from "next/headers";
import { getCurrentUser, startSession } from "@/server/auth";
import { exchangeCode, linkGoogle, LinkError, OAUTH_COOKIE, type OAuthState, userForGoogle } from "@/server/google";

const go = (location: string) => new Response(null, { status: 303, headers: { Location: location } });

/** Google sends the visitor back here with ?code&state. */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const jar = await cookies();
  let s: OAuthState | null = null;
  try {
    s = JSON.parse(jar.get(OAUTH_COOKIE)?.value ?? "null");
  } catch {}
  jar.delete({ name: OAUTH_COOKIE, path: "/api/auth/google" });

  const invite = s?.add ? `add=${encodeURIComponent(s.add)}` : "";
  const fail = (code: string) => go(s?.link ? `/?account=${code}` : `/login?error=${code}${invite ? `&${invite}` : ""}`);

  if (params.get("error")) return fail("google_cancelled"); // e.g. the person closed the consent screen
  const code = params.get("code");
  if (!s || !code || params.get("state") !== s.state) return fail("google_expired");

  try {
    const g = await exchangeCode(req, code, s);
    if (s.link) {
      const me = await getCurrentUser();
      if (!me) return fail("google_expired");
      linkGoogle(me.id, g);
      return go("/?account=google_linked");
    }
    const { id, created } = userForGoogle(g);
    await startSession(id);
    track(id, "auth", created ? "signup" : "login", null, { method: "google" });
    const q = [created ? "welcome=1" : "", invite].filter(Boolean).join("&");
    return go(`/${q ? `?${q}` : ""}`);
  } catch (e) {
    if (e instanceof LinkError) return fail("google_taken");
    console.error("[google login]", e);
    return fail("google_failed");
  }
}
