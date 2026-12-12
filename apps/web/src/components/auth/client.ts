"use client";

import { AUTH_BASE_PATH } from "@myfinancespace/core/auth";
import { createAuthClient } from "better-auth/react";

/** Sign-in calls from the browser. Same origin, so the session travels as a cookie. */
export const authClient = createAuthClient({
  baseURL: typeof window === "undefined" ? undefined : window.location.origin,
  basePath: AUTH_BASE_PATH,
});

/**
 * Signs out on the server, then reloads the app at sign-in. The full reload
 * drops everything this session held in memory: the cached session, which
 * would otherwise send the sign-in page straight back into the app, and the
 * workspace state, so the next person to sign in on this browser starts clean.
 * Returns false if the server didn't sign out.
 */
export async function signOutAndReload(): Promise<boolean> {
  const { error } = await authClient.signOut();
  if (error) return false;
  window.location.replace("/sign-in");
  return true;
}

/** Where to go after signing in: a path inside this app, never another site. */
export function safeNext(next: string | null): string {
  return next && /^\/(?![/\\])/.test(next) && !next.startsWith("/sign-") ? next : "/";
}
