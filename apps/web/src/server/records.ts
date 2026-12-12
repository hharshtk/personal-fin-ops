import "server-only";
import { mergePatch } from "@myfinancespace/core/commands";
import { dateIn } from "@myfinancespace/core/format";
import {
  LOCKED_TRANSACTION_EDITABLE,
  RECORD_NOUNS,
  SERVER_FIELDS,
  categoryNameTaken,
  deleteBlocker,
  firstError,
  isCollection,
  validateRecord,
  type AnyRecord,
  type Collection,
  type RecordTypes,
} from "@myfinancespace/core/records";
import { canEditTransaction } from "@myfinancespace/core/transactions";
import type { Transaction } from "@myfinancespace/core/types";
import { createRepositories, type RecordRepository, type Repositories } from "@myfinancespace/db";
import { apiError, failure, readJson, requireUser, type SignedInUser } from "./api";
import { getDb } from "./auth";

/**
 * The record commands behind `/api/v1/<collection>` (Article 3): create, get,
 * update, delete and restore for every collection in `@myfinancespace/core/records`.
 * Each one checks the caller, validates with the core's rules (the same ones
 * the clients run first), and touches only the caller's own records.
 */

interface Store<T extends { id: string }> {
  get(userId: string, id: string): Promise<T | undefined>;
  create(userId: string, record: T): Promise<T>;
  /** Stores `record` whole in place of the current one. */
  replace(userId: string, record: T): Promise<T>;
  delete(userId: string, id: string): Promise<void>;
  restore(userId: string, id: string): Promise<T>;
}

/** Every field of `current` that `next` leaves out is cleared, so the stored record becomes `next` exactly. */
function replacement<T extends object>(current: T, next: T): Partial<T> {
  return { ...Object.fromEntries(Object.keys(current).map((key) => [key, undefined])), ...next } as Partial<T>;
}

function plain<T extends { id: string }>(repo: RecordRepository<T>): Store<T> {
  return {
    get: (userId, id) => repo.get(userId, id),
    create: (userId, record) => repo.create(userId, record),
    async replace(userId, record) {
      const current = await repo.get(userId, record.id);
      return repo.update(userId, record.id, replacement(current ?? record, record));
    },
    delete: (userId, id) => repo.delete(userId, id),
    restore: (userId, id) => repo.restore(userId, id),
  };
}

function stores(r: Repositories): { [C in Collection]: Store<RecordTypes[C]> } {
  return {
    categories: plain(r.categories),
    accounts: plain(r.cashAccounts),
    cards: plain(r.cards),
    loans: plain(r.loans),
    holdings: plain(r.holdings),
    assets: plain(r.assets),
    policies: plain(r.policies),
    // A goal is saved whole, with what is earmarked for it.
    goals: {
      get: (userId, id) => r.goals.get(userId, id),
      create: async (userId, goal) => (await r.goals.get(userId, goal.id)) ?? r.goals.save(userId, goal),
      replace: (userId, goal) => r.goals.save(userId, goal),
      delete: (userId, id) => r.goals.delete(userId, id),
      restore: (userId, id) => r.goals.restore(userId, id),
    },
    commitments: plain(r.commitments),
    transactions: plain(r.transactions),
  };
}

export interface Caller {
  user: SignedInUser;
  repositories: Repositories;
  /** The caller's today, in their time zone (Article 6). */
  today: string;
}

/** The signed-in caller, their repositories and their today, or the response to return instead. */
export async function caller(request: Request): Promise<Caller | Response> {
  const user = await requireUser(request);
  if (user instanceof Response) return user;
  const repositories = createRepositories(getDb());
  const profile = await repositories.users.get(user.id);
  if (!profile) return apiError(404, "user_not_found", "This account no longer exists. Sign in again.");
  return { user, repositories, today: dateIn(profile.timeZone, Date.now()) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The collection and record id in a path, or a 404 response. */
export function resolve(collection: string, id?: string): { collection: Collection; id?: string } | Response {
  if (!isCollection(collection)) return apiError(404, "not_found", `There is no /api/v1/${collection} endpoint.`);
  if (id !== undefined && !UUID.test(id)) return apiError(404, "not_found", `No ${RECORD_NOUNS[collection]} with id ${id}.`);
  return { collection, id: id?.toLowerCase() };
}

const invalid = (errors: Partial<Record<string, string>>) => apiError(422, "invalid_record", firstError(errors), { fields: errors });

/** Rules that need the user's other records. Undefined when the record may be stored. */
async function conflict(c: Caller, collection: Collection, record: AnyRecord): Promise<Response | undefined> {
  if (collection === "categories" && categoryNameTaken(await c.repositories.categories.list(c.user.id), record as RecordTypes["categories"])) {
    const message = "You already have a category with that name.";
    return apiError(409, "duplicate", message, { fields: { name: message } });
  }
}
const notFound = (collection: Collection, id: string) => apiError(404, "not_found", `No ${RECORD_NOUNS[collection]} with id ${id}.`);
const stripServerFields = (collection: Collection, body: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(body).filter(([key]) => !SERVER_FIELDS[collection]?.includes(key)));

/** `<collection>.create`. A retry with the same id returns the stored record and changes nothing. */
export async function createRecord(request: Request, collection: Collection): Promise<Response> {
  const c = await caller(request);
  if (c instanceof Response) return c;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  // The user enters records by hand; bank imports will arrive another way.
  const input = collection === "transactions" ? { ...stripServerFields(collection, body), source: "manual", status: "cleared" } : body;
  const checked = validateRecord(collection, input, { today: c.today, creating: true });
  if (!checked.ok) return invalid(checked.errors);
  try {
    const store = stores(c.repositories)[collection];
    // A retried create returns what is stored, whatever else has changed since.
    const stored = await store.get(c.user.id, checked.value.id);
    if (stored) return Response.json(stored, { status: 201, headers: { "Cache-Control": "no-store" } });
    const clash = await conflict(c, collection, checked.value);
    if (clash) return clash;
    const saved = await store.create(c.user.id, checked.value as never);
    return Response.json(saved, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error, `${collection}.create`);
  }
}

/** `<collection>.get`. */
export async function getRecord(request: Request, collection: Collection, id: string): Promise<Response> {
  const c = await caller(request);
  if (c instanceof Response) return c;
  try {
    const found = await stores(c.repositories)[collection].get(c.user.id, id);
    return found ? Response.json(found, { headers: { "Cache-Control": "private, no-store" } }) : notFound(collection, id);
  } catch (error) {
    return failure(error, `${collection}.get`);
  }
}

/**
 * `<collection>.update`. The body is a JSON merge patch: the fields to change,
 * with `null` to clear one. The whole record is validated after the merge.
 */
export async function updateRecord(request: Request, collection: Collection, id: string): Promise<Response> {
  const c = await caller(request);
  if (c instanceof Response) return c;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const store = stores(c.repositories)[collection];
  try {
    const current: AnyRecord | undefined = await store.get(c.user.id, id);
    if (!current) return notFound(collection, id);
    const patch = stripServerFields(collection, body);
    if (collection === "transactions" && !canEditTransaction(current as Transaction)) {
      const locked = Object.keys(patch).filter((key) => key !== "id" && !(LOCKED_TRANSACTION_EDITABLE as string[]).includes(key));
      if (locked.length) {
        return apiError(409, "locked", "This transaction came from a bank statement or pays a bill. Only its category and note can change.", { fields: locked });
      }
    }
    const checked = validateRecord(collection, mergePatch(current, patch), { today: c.today });
    if (!checked.ok) return invalid(checked.errors);
    const clash = await conflict(c, collection, checked.value);
    if (clash) return clash;
    const saved = await store.replace(c.user.id, checked.value as never);
    // Bills still to come follow the commitment's new terms.
    if (collection === "commitments") await c.repositories.occurrences.unschedule(c.user.id, id, { from: c.today });
    return Response.json(saved, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error, `${collection}.update`);
  }
}

/** `<collection>.delete`: a soft delete, refused while other records still use this one. */
export async function deleteRecord(request: Request, collection: Collection, id: string): Promise<Response> {
  const c = await caller(request);
  if (c instanceof Response) return c;
  const store = stores(c.repositories)[collection];
  try {
    if (!(await store.get(c.user.id, id))) return notFound(collection, id);
    const records = await c.repositories.workspace.load(c.user.id, { today: c.today });
    const blocker = deleteBlocker(records, collection, id);
    if (blocker) return apiError(409, "in_use", blocker);
    await store.delete(c.user.id, id);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error, `${collection}.delete`);
  }
}

/** `<collection>.restore`: undoes a delete. Restoring a live record returns it unchanged. */
export async function restoreRecord(request: Request, collection: Collection, id: string): Promise<Response> {
  const c = await caller(request);
  if (c instanceof Response) return c;
  try {
    const restored = await stores(c.repositories)[collection].restore(c.user.id, id);
    return Response.json(restored, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error, `${collection}.restore`);
  }
}
