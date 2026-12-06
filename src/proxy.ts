import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "dechat_session";
const AUTH_PAGES = ["/login", "/signup"];
/** Open to everyone, signed in or not. */
const PUBLIC_PAGES = ["/privacy", "/terms", "/apps"];

/** Fast cookie-presence redirect. Real session checks happen in the API. */
export function proxy(req: NextRequest) {
  if (PUBLIC_PAGES.includes(req.nextUrl.pathname)) return NextResponse.next();
  const signedIn = req.cookies.has(SESSION_COOKIE);
  const isAuthPage = AUTH_PAGES.includes(req.nextUrl.pathname);

  // Keep an invite (?add=username) through the sign-up / log-in detour.
  const add = req.nextUrl.searchParams.get("add");
  const invite = add ? `?add=${encodeURIComponent(add)}` : "";

  if (!signedIn && !isAuthPage) return NextResponse.redirect(new URL(`/login${invite}`, req.url));
  if (signedIn && isAuthPage) return NextResponse.redirect(new URL(`/${invite}`, req.url));
  return NextResponse.next();
}

export const config = {
  // Pages only: skip API, Next internals and static files.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.[a-z0-9]+$).*)"],
};
