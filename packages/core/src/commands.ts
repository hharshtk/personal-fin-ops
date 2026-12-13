/**
 * Every write a client makes, as a serializable command (CONSTITUTION.md,
 * Article 3), the `/api/v1` request that carries it, and the pure change it
 * makes to the records. A client applies that change at once (an optimistic
 * update), sends the request, then takes the server's records as final
 * (Article 7). The web and mobile apps share all three.
 */
import { upsertEquityInput, upsertEquityPlan } from "./employee-equity";
import type { ImportCommit, ImportRecords } from "./imports";
import type { AccountPreferences } from "./preferences";
import type { AnyRecord, CashAccountRecord, Collection, CreditCardRecord, HoldingRecord, RecordTypes } from "./records";
import type { CashAccount, CreditCard, EquityMarketInput, EquityPlan, Holding, ISODate, Transaction } from "./types";
import { EMPTY_WORKSPACE_DATA, type WorkspaceData } from "./workspace";

export type RecordCommand =
  | { type: "create"; collection: Collection; record: AnyRecord }
  /** `patch` is a JSON merge patch: `null` clears a field. */
  | { type: "update"; collection: Collection; id: string; patch: Record<string, unknown> }
  | { type: "delete"; collection: Collection; id: string }
  /** Undoes a delete. `record` is what the client shows until the server answers. */
  | { type: "restore"; collection: Collection; id: string; record: AnyRecord };

export type Command =
  | RecordCommand
  | { type: "equityPlans.save"; plan: EquityPlan }
  | { type: "equityPlans.delete"; id: string }
  | { type: "equityMarketInputs.save"; input: EquityMarketInput }
  | { type: "preferences.update"; patch: Partial<AccountPreferences> }
  /**
   * Saves a statement import (`@myfinancespace/core/imports`). The request
   * carries `commit`, the confirmed plan and the ids the client made; the
   * server builds the records from its copy of the file. `records` is what
   * `planImport` gave the client, shown until the server answers.
   */
  | { type: "imports.commit"; id: string; commit: ImportCommit; records: ImportRecords }
  /** Undoes an import: its transactions go, and the accounts and categories it added if nothing else uses them. */
  | { type: "imports.delete"; id: string }
  /** Undoes `imports.delete`. `records` is what the client shows until the server answers. */
  | { type: "imports.restore"; id: string; records?: ImportRecords }
  /**
   * A clean slate: every record the account holds is deleted, and the user,
   * their sign-in, profile and preferences stay. There is no undo, so the
   * request carries what the user typed to confirm it (`confirmsReset`).
   */
  | { type: "workspace.reset"; confirm: string };

/** What the user types to confirm `workspace.reset`. */
export const RESET_CONFIRMATION = "RESET";

/** Whether `typed` confirms a reset: the word, in any case, with any spaces around it. Clients and the server check it the same way. */
export function confirmsReset(typed: unknown): boolean {
  return typeof typed === "string" && typed.trim().toUpperCase() === RESET_CONFIRMATION;
}

/** The command's name, which is also its endpoint's name: `accounts.create`, `equityPlans.save`. */
export function commandName(c: Command): string {
  return "collection" in c ? `${c.collection}.${c.type}` : c.type;
}

export interface CommandRequest {
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  /** Under the API's origin, for example `/api/v1/accounts`. */
  path: string;
  body?: unknown;
}

const API = "/api/v1";
const segment = (id: string) => encodeURIComponent(id);

/** The HTTP request that carries a command. */
export function commandRequest(c: Command): CommandRequest {
  switch (c.type) {
    case "create":
      return { method: "POST", path: `${API}/${c.collection}`, body: c.record };
    case "update":
      return { method: "PATCH", path: `${API}/${c.collection}/${segment(c.id)}`, body: c.patch };
    case "delete":
      return { method: "DELETE", path: `${API}/${c.collection}/${segment(c.id)}` };
    case "restore":
      return { method: "POST", path: `${API}/${c.collection}/${segment(c.id)}/restore` };
    case "equityPlans.save":
      return { method: "PUT", path: `${API}/equity-plans/${segment(c.plan.id)}`, body: c.plan };
    case "equityPlans.delete":
      return { method: "DELETE", path: `${API}/equity-plans/${segment(c.id)}` };
    case "equityMarketInputs.save":
      return { method: "PUT", path: `${API}/equity-market-inputs`, body: c.input };
    case "preferences.update":
      return { method: "PATCH", path: `${API}/preferences`, body: c.patch };
    case "imports.commit":
      return { method: "POST", path: `${API}/imports/${segment(c.id)}/commit`, body: c.commit };
    case "imports.delete":
      return { method: "DELETE", path: `${API}/imports/${segment(c.id)}` };
    case "imports.restore":
      return { method: "POST", path: `${API}/imports/${segment(c.id)}/restore` };
    case "workspace.reset":
      return { method: "POST", path: `${API}/workspace/reset`, body: { confirm: c.confirm } };
  }
}

/* ───────────── Records as stored, from what the workspace holds ───────────── */

/** The records a workspace holds, and the account preferences beside them. */
export type WorkspaceRecords = WorkspaceData & { preferences: AccountPreferences };

/** A copy of `record` without `keys`. */
function omit<T extends object, K extends keyof T>(record: T, ...keys: K[]): Omit<T, K> {
  const copy = { ...record };
  for (const key of keys) delete copy[key];
  return copy;
}

function withOpening<T extends { id: string }>(data: WorkspaceData, a: T, today: ISODate) {
  const opening = data.openingBalances[a.id] ?? { amount: 0, on: today };
  return { ...a, openingBalance: opening.amount, openingBalanceOn: opening.on };
}

/**
 * A record as stored, rebuilt from the workspace: an account's or card's
 * opening balance comes back from `openingBalances`. `today` stands in for a
 * date the workspace never had.
 */
export function storedRecord<C extends Collection>(data: WorkspaceData, collection: C, id: string, today: ISODate): RecordTypes[C] | undefined {
  const find = <T extends { id: string }>(list: T[]) => list.find((x) => x.id === id);
  switch (collection) {
    case "accounts": {
      const found = find(data.cashAccounts);
      if (!found) return undefined;
      return withOpening(data, omit(found, "balance"), today) as RecordTypes[C];
    }
    case "cards": {
      const found = find(data.cards);
      return (found ? withOpening(data, found, today) : undefined) as RecordTypes[C] | undefined;
    }
    case "holdings": {
      const found = find(data.holdings);
      if (!found) return undefined;
      return { ...omit(found, "sipId"), valuedOn: found.valuedOn ?? today } as RecordTypes[C];
    }
    default:
      return find(listOf(data, collection) as { id: string }[]) as RecordTypes[C] | undefined;
  }
}

/** Collections stored exactly as the workspace holds them, under the same key. */
function listOf(data: WorkspaceData, collection: Exclude<Collection, "accounts" | "cards" | "holdings">) {
  return data[collection];
}

/**
 * `current` with `patch` applied as a JSON merge patch (RFC 7386): a field set
 * to `null` is removed, any other value replaces the field. The record's id
 * never changes. The client and the server merge an update the same way.
 */
export function mergePatch<T extends { id: string }>(current: T, patch: object): T {
  const merged: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (key === "id") continue;
    if (value === null) delete merged[key];
    else if (value !== undefined) merged[key] = value;
  }
  return merged as T;
}

/* ───────────── Applying a command ───────────── */

const newestFirst = (a: Transaction, b: Transaction) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1);

function upsert<T extends { id: string }>(list: readonly T[], item: T): T[] {
  return list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];
}

function withoutKey<T extends object>(map: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(map).filter(([k]) => k !== key));
}

/** Writes a record as stored into the workspace's shape, keeping what the workspace derives. */
function put<T extends WorkspaceData>(data: T, collection: Collection, record: AnyRecord): T {
  switch (collection) {
    case "accounts": {
      const { openingBalance, openingBalanceOn, ...account } = record as CashAccountRecord;
      const current = data.cashAccounts.find((a) => a.id === account.id);
      // The workspace recomputes the balance from the opening balance and the transactions.
      const next: CashAccount = { ...account, balance: current?.balance ?? openingBalance };
      return {
        ...data,
        cashAccounts: upsert(data.cashAccounts, next),
        openingBalances: { ...data.openingBalances, [account.id]: { amount: openingBalance, on: openingBalanceOn } },
      };
    }
    case "cards": {
      const { openingBalance, openingBalanceOn, ...card } = record as CreditCardRecord;
      const next: CreditCard = card;
      return {
        ...data,
        cards: upsert(data.cards, next),
        openingBalances: { ...data.openingBalances, [card.id]: { amount: openingBalance, on: openingBalanceOn } },
      };
    }
    case "holdings": {
      const holding = record as HoldingRecord;
      const sipId = data.holdings.find((h) => h.id === holding.id)?.sipId;
      const next: Holding = sipId ? { ...holding, sipId } : holding;
      return { ...data, holdings: upsert(data.holdings, next) };
    }
    case "transactions":
      return { ...data, transactions: upsert(data.transactions, record as Transaction).sort(newestFirst) };
    default:
      return { ...data, [collection]: upsert(listOf(data, collection) as { id: string }[], record) };
  }
}

function remove<T extends WorkspaceData>(data: T, collection: Collection, id: string): T {
  switch (collection) {
    case "accounts":
      return { ...data, cashAccounts: data.cashAccounts.filter((a) => a.id !== id), openingBalances: withoutKey(data.openingBalances, id) };
    case "cards":
      return { ...data, cards: data.cards.filter((c) => c.id !== id), openingBalances: withoutKey(data.openingBalances, id) };
    case "holdings":
      return { ...data, holdings: data.holdings.filter((h) => h.id !== id) };
    case "commitments":
      // A deleted commitment's bills go with it, as the server stops reading them.
      return { ...data, commitments: data.commitments.filter((c) => c.id !== id), occurrences: data.occurrences.filter((o) => o.commitmentId !== id) };
    default:
      return { ...data, [collection]: (listOf(data, collection) as { id: string }[]).filter((x) => x.id !== id) };
  }
}

/** Every record of an import, as `create` would store each one. */
function putImport<T extends WorkspaceRecords>(data: T, records: ImportRecords, today: ISODate): T {
  const steps: [Collection, AnyRecord[]][] = [
    ["accounts", records.accounts],
    ["cards", records.cards],
    ["categories", records.categories],
  ];
  const withRecords = steps.reduce((next, [collection, list]) => list.reduce((acc, record) => applyCommand(acc, { type: "create", collection, record }, today), next), data);
  // A statement holds hundreds of rows: add them at once and sort once.
  const have = new Set(withRecords.transactions.map((t) => t.id));
  const added = records.transactions.filter((t) => !have.has(t.id));
  return added.length ? { ...withRecords, transactions: [...withRecords.transactions, ...added].sort(newestFirst) } : withRecords;
}

/**
 * The records once `command` has run, computed the way the server will
 * compute them. Pure: the input is never changed. A create whose id is
 * already there changes nothing, as a retried create changes nothing on the
 * server (Article 3).
 */
export function applyCommand<T extends WorkspaceRecords>(data: T, command: Command, today: ISODate): T {
  switch (command.type) {
    case "create":
      return storedRecord(data, command.collection, command.record.id, today) ? data : put(data, command.collection, command.record);
    case "restore":
      return put(data, command.collection, command.record);
    case "update": {
      const current = storedRecord(data, command.collection, command.id, today);
      return current ? put(data, command.collection, mergePatch(current, command.patch)) : data;
    }
    case "delete":
      return remove(data, command.collection, command.id);
    case "equityPlans.save":
      return { ...data, equityPlans: upsertEquityPlan(data.equityPlans, command.plan) };
    case "equityPlans.delete":
      return { ...data, equityPlans: data.equityPlans.filter((p) => p.id !== command.id) };
    case "equityMarketInputs.save":
      return { ...data, equityMarketInputs: upsertEquityInput(data.equityMarketInputs, command.input) };
    case "preferences.update":
      return { ...data, preferences: { ...data.preferences, ...command.patch } };
    case "imports.commit":
    case "imports.restore":
      return command.records ? putImport(data, command.records, today) : data;
    case "imports.delete":
      return { ...data, transactions: data.transactions.filter((t) => t.importId !== command.id) };
    case "workspace.reset":
      // Every record goes; the profile, preferences and today stay. The fixtures' extras go too, as the server has none.
      return confirmsReset(command.confirm) ? ({ ...omit(data, "pastFlows", "portfolioXirr"), ...EMPTY_WORKSPACE_DATA } as T) : data;
  }
}
