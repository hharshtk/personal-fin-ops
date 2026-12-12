import { getAuth } from "@/server/auth";

/**
 * Better Auth's endpoints under /api/v1/auth: `sign-up/email`,
 * `sign-in/email`, `sign-out` and `get-session` among them. Their contract is
 * Better Auth's, which its web and Expo clients rely on (Decision 5).
 *
 * Errors keep Better Auth's `code` and `message` for those clients, and also
 * carry the `{ error: { code, message } }` every /api/v1 endpoint returns
 * (Article 4), with the code in lower case.
 */
async function handle(request: Request): Promise<Response> {
  const response = await getAuth().handler(request);
  if (response.ok || !response.headers.get("content-type")?.includes("application/json")) return response;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  if (!body || typeof body !== "object" || "error" in body) return response;
  const { code, message } = body as { code?: unknown; message?: unknown };
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(
    JSON.stringify({
      ...body,
      error: {
        code: typeof code === "string" ? code.toLowerCase() : "auth_failed",
        message: typeof message === "string" ? message : response.statusText || "Sign-in failed.",
      },
    }),
    { status: response.status, statusText: response.statusText, headers },
  );
}

export const GET = handle;
export const POST = handle;
