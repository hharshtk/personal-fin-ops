import { connection } from "next/server";
import { firstError } from "@myfinancespace/core/records";
import { validatePreferences } from "@myfinancespace/core/preferences";
import { apiError, failure, readJson } from "@/server/api";
import { caller } from "@/server/records";

/** `preferences.get`: the account-level preferences (Article 11). */
export async function GET(request: Request) {
  await connection();
  const c = await caller(request);
  if (c instanceof Response) return c;
  try {
    return Response.json(await c.repositories.users.preferences.get(c.user.id), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return failure(error, "preferences.get");
  }
}

/** `preferences.update`: the preferences to change. They sync to every device signed in to the account. */
export async function PATCH(request: Request) {
  const c = await caller(request);
  if (c instanceof Response) return c;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const checked = validatePreferences(body);
  if (!checked.ok) return apiError(422, "invalid_preferences", firstError(checked.errors), { fields: checked.errors });
  try {
    return Response.json(await c.repositories.users.preferences.update(c.user.id, checked.value), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error, "preferences.update");
  }
}
