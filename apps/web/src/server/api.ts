import "server-only";
import type { ApiErrorBody } from "@myfinancespace/core/api";
import { StorageError } from "@myfinancespace/db";
import { getAuth } from "./auth";

/** An error response in the one shape every /api/v1 endpoint uses (Article 4). */
export function apiError(status: number, code: string, message: string, details?: unknown): Response {
  const body: ApiErrorBody = { error: { code, message, ...(details === undefined ? {} : { details }) } };
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** The request's JSON object body, or a 400 response when it isn't one. */
export async function readJson(request: Request): Promise<Record<string, unknown> | Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "invalid_json", "Send the request body as JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return apiError(400, "invalid_json", "Send the request body as a JSON object.");
  return body as Record<string, unknown>;
}

const pgError = (error: unknown): { code?: string; constraint?: string } => {
  const cause = (error as { cause?: unknown }).cause;
  const own = error as { code?: unknown; constraint?: unknown };
  if (typeof own.code === "string" && /^\d{2}[0-9A-Z]{3}$/.test(own.code)) return { code: own.code, constraint: own.constraint as string | undefined };
  return cause && cause !== error ? pgError(cause) : {};
};

/**
 * The response for an error a command threw: storage errors and broken
 * database rules map to their own codes (Article 4), anything else is logged
 * and answered with a 500 that says nothing about the internals.
 */
export function failure(error: unknown, command: string): Response {
  if (error instanceof StorageError) {
    const status = { not_found: 404, id_conflict: 409, invalid_record: 422, invalid_cursor: 400 }[error.code];
    return apiError(status, error.code, error.message);
  }
  const { code, constraint } = pgError(error);
  if (code === "23503") {
    return apiError(422, "invalid_reference", "Something this record points to doesn’t exist. Check the account, category or other record you chose.");
  }
  if (code === "23505") {
    if (constraint === "categories_user_id_name_key") {
      return apiError(409, "duplicate", "You already have a category with that name.", { fields: { name: "You already have a category with that name." } });
    }
    return apiError(409, "duplicate", "A record like this already exists.");
  }
  if (code === "23514" || code === "22003" || code === "22007" || code === "22008") {
    return apiError(422, "invalid_record", "This record breaks one of the rules for its fields. Check the amounts and dates.");
  }
  console.error(`${command} failed:`, error instanceof Error ? `${error.name}: ${error.message}` : error);
  return apiError(500, "internal", "Something went wrong saving that. Try again.");
}

export interface SignedInUser {
  id: string;
  email: string;
  name: string;
}

/**
 * The user behind the request, from the web session cookie or a native app's
 * `Authorization: Bearer` token. Without a valid session, a 401 response to
 * return as is:
 *
 *   const user = await requireUser(request);
 *   if (user instanceof Response) return user;
 */
export async function requireUser(request: Request): Promise<SignedInUser | Response> {
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return apiError(401, "unauthenticated", "Sign in to use this.");
  return { id: session.user.id, email: session.user.email, name: session.user.name };
}
