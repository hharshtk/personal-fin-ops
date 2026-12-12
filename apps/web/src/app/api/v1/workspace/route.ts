import { connection } from "next/server";
import type { WorkspaceResponse } from "@myfinancespace/core/api";
import { addDays, addMonths, dateIn, monthOf } from "@myfinancespace/core/format";
import { DEMO_EMAIL, createRepositories } from "@myfinancespace/db";
import { apiError, requireUser } from "@/server/api";
import { getDb } from "@/server/auth";

/**
 * workspace.get: everything the signed-in user's screens show, as of their
 * own today. A new account has no records, so every list comes back empty.
 * Writes go through the record commands (`/api/v1/<collection>`), and a
 * client reads the workspace again afterwards to take the server's figures.
 */
export async function GET(request: Request) {
  await connection();
  const user = await requireUser(request);
  if (user instanceof Response) return user;

  const repositories = createRepositories(getDb());
  const profile = await repositories.users.get(user.id);
  if (!profile) return apiError(404, "user_not_found", "This account no longer exists. Sign in again.");
  const today = dateIn(profile.timeZone, Date.now());
  // Bills are scheduled ahead for the months the calendar shows: last month to
  // three months on. Until a scheduled job does this (Article 7), reading the
  // workspace does it, so every client sees the same bills.
  const thisMonth = `${monthOf(today)}-01`;
  await repositories.occurrences.schedule(user.id, { from: addMonths(thisMonth, -1), to: addDays(addMonths(thisMonth, 4), -1) });
  const workspace = await repositories.workspace.load(user.id, { today });

  const body: WorkspaceResponse = {
    ...workspace,
    today,
    profile: {
      id: profile.id,
      displayName: profile.displayName,
      email: profile.email,
      timeZone: profile.timeZone,
      baseCurrency: profile.baseCurrency,
      isDemo: profile.email === DEMO_EMAIL,
    },
  };
  return Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
}
