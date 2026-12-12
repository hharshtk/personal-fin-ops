import { readEquityPlan, validateEquityPlan } from "@myfinancespace/core/employee-equity";
import { apiError, failure, readJson } from "@/server/api";
import { caller } from "@/server/records";

type Params = { params: Promise<{ id: string }> };

/**
 * `equityPlans.save`: creates or replaces an ESOP grant or ESPP offering with
 * its tranches, purchase dates and activity, all at once. Saving a deleted
 * plan restores it, which is how a delete is undone.
 */
export async function PUT(request: Request, { params }: Params) {
  const c = await caller(request);
  if (c instanceof Response) return c;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const { id } = await params;
  const plan = readEquityPlan(body);
  if (!plan) return apiError(422, "invalid_record", "That isn’t a complete ESOP grant or ESPP offering.");
  if (plan.id !== id.toLowerCase()) return apiError(422, "invalid_record", "The plan’s id must match the address it is saved to.");
  const problem = validateEquityPlan(plan, c.today);
  if (problem) return apiError(422, "invalid_record", problem);
  try {
    return Response.json(await c.repositories.equityPlans.save(c.user.id, plan), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error, "equityPlans.save");
  }
}

/** `equityPlans.delete`: a soft delete. Saving the plan again undoes it. */
export async function DELETE(request: Request, { params }: Params) {
  const c = await caller(request);
  if (c instanceof Response) return c;
  try {
    await c.repositories.equityPlans.delete(c.user.id, (await params).id.toLowerCase());
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error, "equityPlans.delete");
  }
}
