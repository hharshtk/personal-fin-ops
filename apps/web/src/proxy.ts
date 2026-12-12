import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Sends anyone without a session cookie to sign-in, then back where they were
 * going. It is the quick, optimistic check: it only looks for the cookie. The
 * API verifies the session on every request (`requireUser`), and the app shell
 * sends a stale cookie back to sign-in.
 */
export function proxy(request: NextRequest) {
  if (getSessionCookie(request)) return NextResponse.next();
  const signIn = new URL("/sign-in", request.url);
  const destination = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  if (destination !== "/") signIn.searchParams.set("next", destination);
  return NextResponse.redirect(signIn);
}

export const config = {
  // Pages only. The API answers for itself with a 401, and the sign-in pages and static files stay open.
  matcher: ["/((?!api/|_next/static|_next/image|sign-in|sign-up|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|webp|ico|txt|xml|webmanifest)$).*)"],
};
