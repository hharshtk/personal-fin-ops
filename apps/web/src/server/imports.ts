import "server-only";
import {
  IMPORT_MAX_BYTES,
  initialPlan,
  planImport,
  readImportPlan,
  type ImportDetail,
  type ImportRecords,
} from "@myfinancespace/core/imports";
import { categoryNameTaken, deleteBlocker, firstError, validateRecord, type Collection } from "@myfinancespace/core/records";
import { inTransaction, type ImportCreated, type StoredImport } from "@myfinancespace/db";
import { apiError, failure, readJson } from "./api";
import { getDb } from "./auth";
import { ImportFileError, readImportFile } from "./import-files";
import { importModel, NEEDS_CREDIT, needsCredit } from "./models";
import { caller, type Caller } from "./records";

/**
 * Statement imports behind `/api/v1/imports` (Articles 3 and 4). See
 * `@myfinancespace/core/imports` for the flow; the agent that works out the
 * plan is `./import-agent.ts`.
 *
 *   POST   /api/v1/imports                imports.upload    multipart: `id` (the client's UUIDv7) and `file`
 *   GET    /api/v1/imports                imports.list      newest first, `?cursor=&limit=`
 *   GET    /api/v1/imports/<id>           imports.get       the import, its file and its plan
 *   POST   /api/v1/imports/<id>/chat      imports.chat      the import agent
 *   POST   /api/v1/imports/<id>/commit    imports.commit    `{ plan, ids }`
 *   DELETE /api/v1/imports/<id>           imports.delete    undo an import, or discard a draft
 *   POST   /api/v1/imports/<id>/restore   imports.restore   undo the undo
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "no-store" };

export function toDetail(s: StoredImport): ImportDetail {
  const detail: ImportDetail & Partial<Pick<StoredImport, "created" | "deleted">> = { ...s };
  delete detail.created;
  delete detail.deleted;
  return detail;
}

const notFound = (id: string) => apiError(404, "not_found", `No import with id ${id}.`);

/** The caller's live import with `id`, or the response to return instead. */
export async function liveImport(c: Caller, id: string): Promise<StoredImport | Response> {
  if (!UUID.test(id)) return notFound(id);
  const found = await c.repositories.imports.get(c.user.id, id.toLowerCase());
  return found && !found.deleted ? found : notFound(id);
}

/** `imports.upload`: reads the file and stores it as a draft with a first plan. A retry with the same id returns the stored draft. */
export async function uploadImport(request: Request): Promise<Response> {
  const c = await caller(request);
  if (c instanceof Response) return c;
  if (Number(request.headers.get("content-length")) > IMPORT_MAX_BYTES + 64 * 1024) {
    return apiError(413, "too_large", "That file is larger than 10 MB. Upload a shorter statement, or split it by month.");
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return apiError(400, "invalid_upload", "Send the file as multipart/form-data, with the fields id and file.");
  }
  const id = form.get("id");
  const file = form.get("file");
  if (typeof id !== "string" || !UUID.test(id)) return apiError(422, "invalid_record", "The import needs a UUID id.", { fields: { id: "The import needs a UUID id." } });
  if (!(file instanceof File)) return apiError(422, "invalid_record", "Choose a file to upload.", { fields: { file: "Choose a file to upload." } });
  if (file.size > IMPORT_MAX_BYTES) return apiError(413, "too_large", "That file is larger than 10 MB. Upload a shorter statement, or split it by month.");

  try {
    const existing = await c.repositories.imports.get(c.user.id, id.toLowerCase());
    if (existing) return existing.deleted ? apiError(409, "id_conflict", "That import was discarded. Upload the file again.") : Response.json(toDetail(existing), { status: 201, headers: NO_STORE });
    const { importModel: chosen } = await c.repositories.users.preferences.get(c.user.id);
    const { model, info } = importModel(chosen);
    const reader = { model, signal: request.signal, ...(!info.readsDocuments && { spreadsheetsOnly: info.name }) };
    const read = await readImportFile({ name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) }, reader);
    const rowCount = read.tables.reduce((n, t) => n + t.rows.length, 0);
    const stored = await c.repositories.imports.create(c.user.id, { id: id.toLowerCase(), file: read, plan: initialPlan(read), rowCount });
    return Response.json(toDetail(stored), { status: 201, headers: NO_STORE });
  } catch (error) {
    if (error instanceof ImportFileError) return apiError(422, error.code, error.message);
    if ((error as Error)?.name === "AbortError") return apiError(408, "timeout", "Reading the file took too long. Try a shorter statement, or .xlsx or .csv.");
    // Reading a PDF can fail at the model provider or the gateway: say so without passing on what it said.
    if (needsCredit(error)) return apiError(402, "reader_needs_credit", NEEDS_CREDIT);
    if ((error as Error)?.name?.startsWith("AI_") || (error as Error)?.name?.startsWith("Gateway")) {
      console.error("imports.upload failed:", `${(error as Error).name}: ${(error as Error).message}`);
      return apiError(502, "reader_failed", "The file couldn’t be read just now. Try again, or upload the statement as .xlsx or .csv.");
    }
    return failure(error, "imports.upload");
  }
}

/** `imports.list`. */
export async function listImports(request: Request): Promise<Response> {
  const c = await caller(request);
  if (c instanceof Response) return c;
  const url = new URL(request.url);
  try {
    const page = await c.repositories.imports.list(c.user.id, {
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : undefined,
    });
    return Response.json(page, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return failure(error, "imports.list");
  }
}

/** `imports.get`. */
export async function getImport(request: Request, id: string): Promise<Response> {
  const c = await caller(request);
  if (c instanceof Response) return c;
  try {
    const found = await liveImport(c, id);
    return found instanceof Response ? found : Response.json(toDetail(found), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return failure(error, "imports.get");
  }
}

const COLLECTIONS: [Collection, keyof ImportRecords][] = [
  ["accounts", "accounts"],
  ["cards", "cards"],
  ["categories", "categories"],
  ["transactions", "transactions"],
];

/**
 * `imports.commit`. The body is `{ plan, ids }` (`ImportCommit`). The server
 * builds the records itself, from its copy of the file, with the core's
 * `planImport` (Article 3: plan, then commit), validates each one as its own
 * create would, and stores them together. A retry of a committed import
 * returns it unchanged.
 */
export async function commitImport(request: Request, id: string): Promise<Response> {
  const c = await caller(request);
  if (c instanceof Response) return c;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  try {
    const stored = await liveImport(c, id);
    if (stored instanceof Response) return stored;
    if (stored.status === "committed") return Response.json(toDetail(stored), { headers: NO_STORE });

    const plan = readImportPlan(body.plan);
    if (!plan.ok) return apiError(422, "invalid_plan", firstError(plan.errors), { fields: plan.errors });
    const ids = body.ids;
    if (typeof ids !== "object" || ids === null || Array.isArray(ids) || !Object.values(ids).every((v) => typeof v === "string" && UUID.test(v))) {
      return apiError(422, "invalid_plan", "Every record the import adds needs a UUID id.", { fields: { ids: "Every record the import adds needs a UUID id." } });
    }

    const records = await c.repositories.workspace.load(c.user.id, { today: c.today });
    const preview = planImport(records, stored.file, plan.value, { today: c.today, importId: stored.id, ids: ids as Record<string, string> });
    if (preview.problems.length) return apiError(422, "import_incomplete", preview.problems[0], { problems: preview.problems });
    if (preview.newIds.length) return apiError(422, "plan_changed", "Your records changed since you reviewed this import. Review it again.", { missing: preview.newIds.length });
    if (!preview.records.transactions.length) return apiError(422, "nothing_to_import", "Every row is already in your ledger or left out, so there’s nothing to import.");

    for (const [collection, key] of COLLECTIONS) {
      for (const record of preview.records[key]) {
        const checked = validateRecord(collection, record, { today: c.today, creating: true });
        if (!checked.ok) {
          const what = collection === "transactions" ? `A row dated ${(record as { date?: string }).date ?? "?"}` : `The new ${collection.slice(0, -1)}`;
          return apiError(422, "invalid_record", `${what}: ${firstError(checked.errors)}`, { collection, id: record.id, fields: checked.errors });
        }
      }
    }
    const taken = preview.records.categories.find((cat) => categoryNameTaken(records.categories, cat));
    if (taken) return apiError(409, "duplicate", `You already have a category called ${taken.name}. Use it instead of adding another.`);

    const { accounts, cards, categories, transactions } = preview.records;
    const committed = await inTransaction(getDb(), async (r) => {
      for (const a of accounts) await r.cashAccounts.create(c.user.id, a);
      for (const card of cards) await r.cards.create(c.user.id, card);
      for (const cat of categories) await r.categories.create(c.user.id, cat);
      await r.transactions.createMany(c.user.id, transactions);
      return r.imports.markCommitted(c.user.id, stored.id, {
        plan: plan.value,
        created: { accounts: [...accounts, ...cards].map((x) => x.id), categories: categories.map((x) => x.id) },
        transactionCount: transactions.length,
      });
    });
    return Response.json(toDetail(committed), { headers: NO_STORE });
  } catch (error) {
    return failure(error, "imports.commit");
  }
}

/**
 * `imports.delete`. For a committed import, an undo: its transactions are
 * soft-deleted, and so are the accounts, cards and categories it added that
 * nothing else uses now. For a draft, discards it.
 */
export async function deleteImport(request: Request, id: string): Promise<Response> {
  const c = await caller(request);
  if (c instanceof Response) return c;
  try {
    const stored = await liveImport(c, id);
    if (stored instanceof Response) return stored;
    const alsoDelete: ImportCreated = { accounts: [], categories: [] };
    if (stored.status === "committed" && stored.created) {
      const records = await c.repositories.workspace.load(c.user.id, { today: c.today });
      const without = { ...records, transactions: records.transactions.filter((t) => t.importId !== stored.id) };
      const cardIds = new Set(records.cards.map((x) => x.id));
      alsoDelete.accounts = stored.created.accounts.filter((x) => !deleteBlocker(without, cardIds.has(x) ? "cards" : "accounts", x));
      alsoDelete.categories = stored.created.categories.filter((x) => !deleteBlocker(without, "categories", x));
    }
    await inTransaction(getDb(), (r) => r.imports.remove(c.user.id, stored.id, alsoDelete));
    return new Response(null, { status: 204, headers: NO_STORE });
  } catch (error) {
    return failure(error, "imports.delete");
  }
}

/** `imports.restore`: undoes `imports.delete`. Restoring a live import returns it unchanged. */
export async function restoreImport(request: Request, id: string): Promise<Response> {
  const c = await caller(request);
  if (c instanceof Response) return c;
  if (!UUID.test(id)) return notFound(id);
  try {
    const restored = await inTransaction(getDb(), (r) => r.imports.restore(c.user.id, id.toLowerCase()));
    return Response.json(toDetail(restored), { headers: NO_STORE });
  } catch (error) {
    return failure(error, "imports.restore");
  }
}
