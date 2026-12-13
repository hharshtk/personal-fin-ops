import { confirmsReset, RESET_CONFIRMATION } from "@myfinancespace/core/commands";
import { apiError, failure, readJson } from "@/server/api";
import { caller } from "@/server/records";

/**
 * workspace.reset: a clean slate. Deletes every record the signed-in user
 * holds (accounts, cards, transactions, categories, bills, investments,
 * goals, equity plans and statement imports), softly, so their other devices
 * learn they went. Their sign-in, profile and preferences stay. There is no
 * undo, so the body must carry what the user typed to confirm it:
 * `{ "confirm": "RESET" }`.
 */
export async function POST(request: Request) {
  const c = await caller(request);
  if (c instanceof Response) return c;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  if (!confirmsReset(body.confirm)) {
    return apiError(422, "confirmation_required", `Type ${RESET_CONFIRMATION} to confirm. Resetting deletes every record in this account and can’t be undone.`, {
      fields: { confirm: `Type ${RESET_CONFIRMATION} to confirm.` },
    });
  }
  try {
    const { deleted } = await c.repositories.workspace.reset(c.user.id);
    return Response.json({ deleted }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error, "workspace.reset");
  }
}
