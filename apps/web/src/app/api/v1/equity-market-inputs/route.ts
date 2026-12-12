import { readEquityInput, validateEquityInput } from "@myfinancespace/core/employee-equity";
import { apiError, failure, readJson } from "@/server/api";
import { caller } from "@/server/records";

/**
 * `equityMarketInputs.save`: a share price or exchange rate the user entered.
 * A second value for the same security or currency and day replaces the first.
 */
export async function PUT(request: Request) {
  const c = await caller(request);
  if (c instanceof Response) return c;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const input = readEquityInput(body);
  if (!input) return apiError(422, "invalid_record", "Send a price or FX rate with its key, date and value.");
  const problem = validateEquityInput(input, c.today);
  if (problem) return apiError(422, "invalid_record", problem);
  try {
    return Response.json(await c.repositories.equityMarketInputs.save(c.user.id, input), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error, "equityMarketInputs.save");
  }
}
