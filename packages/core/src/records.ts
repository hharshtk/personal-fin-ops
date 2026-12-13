/**
 * The records a user creates, edits and deletes (CONSTITUTION.md, Article 3):
 * the shape each one is stored in, the validation that clients run early and
 * the server runs again, and what a delete would leave pointing at nothing.
 *
 * Each collection is one resource under `/api/v1` (see `commands.ts`):
 *
 *   POST   /api/v1/<collection>               <collection>.create   the record, with the id the client made
 *   GET    /api/v1/<collection>/<id>          <collection>.get
 *   PATCH  /api/v1/<collection>/<id>          <collection>.update   the fields that change
 *   DELETE /api/v1/<collection>/<id>          <collection>.delete   a soft delete
 *   POST   /api/v1/<collection>/<id>/restore  <collection>.restore  undoes a delete
 *
 * Pure: "today" is a parameter, and nothing here reads the clock.
 */
import { ASSET_CLASSES, type WorkspaceData } from "./workspace";
import { fromUTC, toUTC } from "./format";
import { fromMinorUnits, toMinorUnits } from "./money";
import { DRAFT_METHODS } from "./transactions";
import type {
  AssetClass,
  CashAccount,
  CashAccountKind,
  Category,
  CategoryGroup,
  Commitment,
  CommitmentKind,
  CreditCard,
  EntityKind,
  EntityRef,
  Goal,
  GoalAllocation,
  Holding,
  ISODate,
  Loan,
  LoanKind,
  PaymentMethod,
  PhysicalAsset,
  Policy,
  Transaction,
  TxnType,
} from "./types";

/* ───────────── Stored shapes ───────────── */

/** A bank, cash or deposit account as stored: the balance it opened with, not the computed `balance`. */
export type CashAccountRecord = Omit<CashAccount, "balance"> & {
  /** The balance at the start of `openingBalanceOn`, before that day's transactions. */
  openingBalance: number;
  openingBalanceOn: ISODate;
};

/** A credit card with its opening balance, negative while money is owed. */
export type CreditCardRecord = CreditCard & { openingBalance: number; openingBalanceOn: ISODate };

/** A holding as stored. `sipId` comes from the SIP that points at it. */
export type HoldingRecord = Omit<Holding, "sipId" | "valuedOn"> & { valuedOn: ISODate };

export interface RecordTypes {
  categories: Category;
  accounts: CashAccountRecord;
  cards: CreditCardRecord;
  loans: Loan;
  holdings: HoldingRecord;
  assets: PhysicalAsset;
  policies: Policy;
  goals: Goal;
  commitments: Commitment;
  transactions: Transaction;
}

/** A collection of records, and the path of its endpoints under `/api/v1`. */
export type Collection = keyof RecordTypes;
export type AnyRecord = RecordTypes[Collection];

export const COLLECTIONS: readonly Collection[] = [
  "categories",
  "accounts",
  "cards",
  "loans",
  "holdings",
  "assets",
  "policies",
  "goals",
  "commitments",
  "transactions",
];

export function isCollection(value: string): value is Collection {
  return (COLLECTIONS as readonly string[]).includes(value);
}

/** What one record of each collection is called in messages. */
export const RECORD_NOUNS: Record<Collection, string> = {
  categories: "category",
  accounts: "account",
  cards: "card",
  loans: "loan",
  holdings: "holding",
  assets: "asset",
  policies: "policy",
  goals: "goal",
  commitments: "bill",
  transactions: "transaction",
};

/** The `EntityRef` kind of each collection's records. */
export const COLLECTION_KINDS: Record<Collection, EntityKind> = {
  categories: "category",
  accounts: "account",
  cards: "card",
  loans: "loan",
  holdings: "holding",
  assets: "asset",
  policies: "policy",
  goals: "goal",
  commitments: "commitment",
  transactions: "transaction",
};

/* ───────────── Codes and their words ───────────── */

export interface Option<T extends string = string> {
  value: T;
  label: string;
}

export const CASH_ACCOUNT_KINDS: readonly Option<CashAccountKind>[] = [
  { value: "savings", label: "Savings account" },
  { value: "current", label: "Current account" },
  { value: "cash", label: "Cash" },
  { value: "wallet", label: "Wallet (UPI Lite, Paytm, Amazon Pay)" },
  { value: "fd", label: "Fixed deposit" },
  { value: "rd", label: "Recurring deposit" },
];

export const CARD_NETWORKS: readonly Option<CreditCard["network"]>[] = [
  { value: "Visa", label: "Visa" },
  { value: "Mastercard", label: "Mastercard" },
  { value: "RuPay", label: "RuPay" },
  { value: "Amex", label: "American Express" },
];

export const LOAN_KINDS: readonly Option<LoanKind>[] = [
  { value: "home", label: "Home loan" },
  { value: "car", label: "Car loan" },
  { value: "education", label: "Education loan" },
  { value: "personal", label: "Personal loan" },
  { value: "family", label: "Loan from family" },
];

export const RATE_TYPES: readonly Option<Loan["rateType"]>[] = [
  { value: "Floating", label: "Floating" },
  { value: "Fixed", label: "Fixed" },
  { value: "Interest-free", label: "Interest-free" },
];

export const HOLDING_CLASSES: readonly Option<AssetClass>[] = ASSET_CLASSES.map((c) => ({ value: c.id, label: c.name }));

export const ASSET_KINDS: readonly Option<PhysicalAsset["kind"]>[] = [
  { value: "real_estate", label: "Property" },
  { value: "vehicle", label: "Vehicle" },
  { value: "gold", label: "Physical gold" },
];

export const POLICY_KINDS: readonly Option<Policy["kind"]>[] = [
  { value: "health", label: "Health" },
  { value: "term", label: "Term life" },
  { value: "vehicle", label: "Vehicle" },
  { value: "home", label: "Home" },
  { value: "parents_health", label: "Parents’ health" },
  { value: "group_health", label: "Group health (employer)" },
];

export const POLICY_FREQUENCIES: readonly Option<Policy["frequency"]>[] = [
  { value: "Yearly", label: "Yearly premium" },
  { value: "Employer-paid", label: "Paid by employer" },
];

export const GOAL_KINDS: readonly Option<Goal["kind"]>[] = [
  { value: "emergency", label: "Emergency fund" },
  { value: "retirement", label: "Retirement" },
  { value: "home", label: "Home" },
  { value: "vehicle", label: "Vehicle" },
  { value: "education", label: "Education" },
  { value: "travel", label: "Travel" },
];

export const GOAL_STATUSES: readonly Option<Goal["status"]>[] = [
  { value: "on_track", label: "On track" },
  { value: "behind", label: "Behind plan" },
  { value: "ahead", label: "Ahead of plan" },
];

export const CATEGORY_GROUPS: readonly Option<CategoryGroup>[] = [
  { value: "essentials", label: "Essentials" },
  { value: "lifestyle", label: "Lifestyle" },
  { value: "income", label: "Income" },
  { value: "commitments", label: "Commitments (EMIs, SIPs, premiums)" },
  { value: "transfers", label: "Transfers between your accounts" },
];

/** Bills a user schedules. Card bills come from card statements, so they aren't one. */
export const BILL_KINDS: readonly Option<Exclude<CommitmentKind, "card">>[] = [
  { value: "utility", label: "Utility (power, water, gas, phone)" },
  { value: "subscription", label: "Subscription" },
  { value: "household", label: "Household (rent, help, society)" },
  { value: "emi", label: "Loan EMI" },
  { value: "sip", label: "SIP or other investment" },
  { value: "deposit", label: "Recurring deposit installment" },
  { value: "insurance", label: "Insurance premium" },
  { value: "transfer", label: "Transfer to your own account" },
];

export const CADENCES: readonly Option<Commitment["cadence"]>[] = [
  { value: "Monthly", label: "Every month" },
  { value: "Bi-monthly", label: "Every two months" },
  { value: "Quarterly", label: "Every quarter" },
  { value: "Yearly", label: "Every year" },
];

const TXN_TYPES: readonly TxnType[] = ["income", "expense", "transfer", "investment", "emi", "card_payment", "refund", "interest", "dividend"];
const METHODS: readonly PaymentMethod[] = [...DRAFT_METHODS, "NACH", "ATM"];
const COMMITMENT_KINDS: readonly CommitmentKind[] = ["card", ...BILL_KINDS.map((k) => k.value)];
/** What a bill or a transaction may belong to. */
const LINK_KINDS: readonly EntityKind[] = ["account", "card", "loan", "holding", "asset", "policy", "goal"];

const values = <T extends string>(options: readonly Option<T>[]) => options.map((o) => o.value);
export const isDepositKind = (kind: CashAccountKind) => kind === "fd" || kind === "rd";
export const isSpendingGroup = (group: CategoryGroup) => group === "essentials" || group === "lifestyle";

/**
 * Categories a new account can start from, when the user asks for them.
 * Nothing is added without asking.
 */
export const STARTER_CATEGORIES: readonly Omit<Category, "id">[] = [
  { name: "Salary", group: "income" },
  { name: "Other income", group: "income" },
  { name: "Groceries", group: "essentials" },
  { name: "Rent & housing", group: "essentials" },
  { name: "Utilities", group: "essentials" },
  { name: "Transport & fuel", group: "essentials" },
  { name: "Health", group: "essentials" },
  { name: "Eating out", group: "lifestyle" },
  { name: "Shopping", group: "lifestyle" },
  { name: "Entertainment", group: "lifestyle" },
  { name: "Travel", group: "lifestyle" },
  { name: "Subscriptions", group: "lifestyle" },
  { name: "Loan EMIs", group: "commitments" },
  { name: "Investments", group: "commitments" },
  { name: "Insurance", group: "commitments" },
  { name: "Transfers", group: "transfers" },
];

/** The category a new bill of `kind` most likely belongs in, from the user's own categories. */
export function suggestedCategory(kind: CommitmentKind, categories: readonly Category[]): string | undefined {
  const groups: Record<CommitmentKind, CategoryGroup[]> = {
    emi: ["commitments"],
    sip: ["commitments"],
    deposit: ["commitments", "transfers"],
    insurance: ["commitments"],
    card: ["transfers"],
    transfer: ["transfers"],
    utility: ["essentials"],
    household: ["essentials"],
    subscription: ["lifestyle", "essentials"],
  };
  const words: Partial<Record<CommitmentKind, RegExp>> = {
    emi: /emi|loan/i,
    sip: /invest|sip|mutual/i,
    insurance: /insur/i,
    utility: /util|electric|bill/i,
    household: /rent|hous|home/i,
    subscription: /subscri/i,
  };
  const inGroups = groups[kind].flatMap((g) => categories.filter((c) => c.group === g));
  const pattern = words[kind];
  return (pattern && inGroups.find((c) => pattern.test(c.name)))?.id ?? inGroups[0]?.id ?? categories[0]?.id;
}

/* ───────────── Validation ───────────── */

/** A message for each field that is wrong, keyed by the record's field name. */
export type FieldErrors = Partial<Record<string, string>>;
export type Validation<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors };

export interface ValidationContext {
  /** The user's today (Article 6). */
  today: ISODate;
  /** The record is being created, not edited. Some fields are only required of new records. */
  creating?: boolean;
}

/** Largest amount a record holds: ₹10,000 crore. */
export const MAX_RECORD_AMOUNT = 1e11;
/** Largest single transaction a user enters, as `validateTransactionDraft` allows. */
const MAX_TRANSACTION_AMOUNT = 1e8;
const MAX_DECIMAL = 1e12;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isISODate(value: unknown): value is ISODate {
  return typeof value === "string" && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) && fromUTC(toUTC(value)) === value;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const blank = (value: unknown) => value === undefined || value === null || (typeof value === "string" && value.trim() === "");
const roundMoney = (n: number) => fromMinorUnits(toMinorUnits(n));
const roundDecimal = (n: number) => Math.round(n * 1e8) / 1e8;

function compact<T extends object>(record: T): T {
  return Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined)) as T;
}

interface TextRule {
  max?: number;
  optional?: boolean;
}
interface NumberRule {
  min?: number;
  max?: number;
  /** Must be above `min`, not equal to it. */
  above?: boolean;
  optional?: boolean;
}

/**
 * Reads fields out of untrusted input, records a message for each one that
 * is missing or wrong, and returns the cleaned value (or undefined).
 */
function reader(input: unknown) {
  const source = isObject(input) ? input : {};
  const errors: FieldErrors = {};
  const fail = (key: string, message: string): undefined => {
    errors[key] ??= message;
    return undefined;
  };
  const raw = (key: string) => source[key];

  function number(key: string, label: string, rule: NumberRule, round: (n: number) => number): number | undefined {
    const v = raw(key);
    if (blank(v)) return rule.optional ? undefined : fail(key, `Enter ${label}.`);
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/,/g, "")) : NaN;
    if (!Number.isFinite(n)) return fail(key, `Enter ${label} as a number.`);
    const { min, max = MAX_DECIMAL, above } = rule;
    if (min !== undefined && (above ? n <= min : n < min)) return fail(key, `${capital(label)} must be ${above ? "more than" : "at least"} ${min}.`);
    if (Math.abs(n) > max) return fail(key, `${capital(label)} can be at most ${max.toLocaleString("en-IN")}.`);
    return round(n) + 0;
  }

  return {
    errors,
    raw,
    has: (key: string) => !blank(raw(key)),
    fail,

    id(key = "id"): string | undefined {
      const v = raw(key);
      if (blank(v)) return fail(key, "A record needs an id.");
      return typeof v === "string" && UUID.test(v) ? v.toLowerCase() : fail(key, "That id isn’t a valid UUID.");
    },

    ref(key: string, label: string, { optional = false } = {}): string | undefined {
      const v = raw(key);
      if (blank(v)) return optional ? undefined : fail(key, `Choose ${label}.`);
      return typeof v === "string" && UUID.test(v) ? v.toLowerCase() : fail(key, `Choose ${label}.`);
    },

    text(key: string, label: string, { max = 120, optional = false }: TextRule = {}): string | undefined {
      const v = raw(key);
      if (blank(v)) return optional ? undefined : fail(key, `Enter ${label}.`);
      if (typeof v !== "string") return fail(key, `Enter ${label} as text.`);
      const s = v.trim();
      return s.length > max ? fail(key, `Keep ${label} to ${max} characters.`) : s;
    },

    code<T extends string>(key: string, label: string, allowed: readonly T[], { optional = false } = {}): T | undefined {
      const v = raw(key);
      if (blank(v)) return optional ? undefined : fail(key, `Choose ${label}.`);
      return allowed.includes(v as T) ? (v as T) : fail(key, `Choose ${label} from the list.`);
    },

    bool(key: string, fallback: boolean): boolean {
      const v = raw(key);
      return typeof v === "boolean" ? v : fallback;
    },

    date(key: string, label: string, { optional = false, notAfter }: { optional?: boolean; notAfter?: ISODate } = {}): ISODate | undefined {
      const v = raw(key);
      if (blank(v)) return optional ? undefined : fail(key, `Pick ${label}.`);
      if (!isISODate(v)) return fail(key, `Pick ${label} as a calendar date.`);
      if (notAfter && v > notAfter) return fail(key, `${capital(label)} can’t be after today.`);
      return v;
    },

    /** Rupees, rounded to paise (Article 6). */
    money(key: string, label: string, rule: NumberRule = { min: 0 }): number | undefined {
      return number(key, label, { max: MAX_RECORD_AMOUNT, ...rule }, roundMoney);
    },

    decimal(key: string, label: string, rule: NumberRule = { min: 0 }): number | undefined {
      return number(key, label, rule, roundDecimal);
    },

    integer(key: string, label: string, rule: NumberRule): number | undefined {
      const n = number(key, label, rule, (x) => x);
      if (n === undefined) return undefined;
      return Number.isInteger(n) ? n : fail(key, `Enter ${label} as a whole number.`);
    },

    day(key: string, label: string): number | undefined {
      const n = number(key, label, { min: 1, max: 31 }, (x) => x);
      if (n === undefined) return undefined;
      return Number.isInteger(n) && n <= 31 ? n : fail(key, `Enter ${label} as a day of the month, 1 to 31.`);
    },

    mask(key: string, { optional = false } = {}): string | undefined {
      const v = raw(key);
      if (blank(v)) return optional ? undefined : fail(key, "Enter the last 4 digits.");
      const s = String(v).trim();
      return /^\d{4}$/.test(s) ? s : fail(key, "Enter exactly the last 4 digits.");
    },

    link(key: string): EntityRef | undefined {
      const v = raw(key);
      if (blank(v)) return undefined;
      if (!isObject(v) || typeof v.kind !== "string" || typeof v.id !== "string" || !LINK_KINDS.includes(v.kind as EntityKind) || !UUID.test(v.id)) {
        return fail(key, "Choose what this belongs to from the list.");
      }
      return { kind: v.kind as EntityKind, id: v.id.toLowerCase() };
    },
  };
}

type Reader = ReturnType<typeof reader>;

function capital(s: string) {
  const word = s.replace(/^(a|an|the) /, "");
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function result<T extends object>(r: Reader, value: T): Validation<T> {
  return Object.keys(r.errors).length ? { ok: false, errors: r.errors } : { ok: true, value: compact(value) };
}

const CURRENCY = "INR" as const;

function readCurrency(r: Reader) {
  const v = r.raw("currency");
  if (!blank(v) && v !== CURRENCY) r.fail("currency", "Only Indian rupee (INR) records are supported for now.");
  return CURRENCY;
}

function readCategory(r: Reader): Validation<Category> {
  const group = r.code("group", "a group", values(CATEGORY_GROUPS));
  const budget = r.money("budget", "a monthly budget", { min: 0, optional: true });
  return result(r, {
    id: r.id()!,
    name: r.text("name", "a name", { max: 60 })!,
    group: group!,
    // Only spending categories carry a budget, and a zero budget is no budget.
    budget: group && isSpendingGroup(group) && budget ? budget : undefined,
  });
}

function readAccount(r: Reader, { today }: ValidationContext): Validation<CashAccountRecord> {
  const kind = r.code("kind", "the type of account", values(CASH_ACCOUNT_KINDS));
  const deposit = kind ? isDepositKind(kind) : false;
  const openingBalanceOn = r.date("openingBalanceOn", "the date of the balance", { notAfter: today });
  const openedOn = r.has("openedOn") ? r.date("openedOn", "the date it was opened", { notAfter: today }) : openingBalanceOn;
  const record: CashAccountRecord = {
    id: r.id()!,
    kind: kind!,
    name: r.text("name", "a name", { max: 80 })!,
    institution: r.text("institution", kind === "cash" ? "where it is kept" : kind === "wallet" ? "the app or provider" : "the bank", { max: 80 })!,
    mask: kind === "cash" ? undefined : r.mask("mask", { optional: true }),
    currency: readCurrency(r),
    openingBalance: r.money("openingBalance", deposit ? "the current value" : "the balance", { min: deposit ? 0 : -MAX_RECORD_AMOUNT })!,
    openingBalanceOn: openingBalanceOn!,
    role: r.text("role", "what it is for", { max: 160, optional: true }) ?? "",
    interestRate: r.decimal("interestRate", "the interest rate", { min: 0, max: 100, optional: true }),
    openedOn: openedOn!,
    liquid: r.bool("liquid", !deposit),
    goalId: r.ref("goalId", "a goal", { optional: true }),
  };
  if (deposit) {
    record.principal = r.money("principal", kind === "rd" ? "the amount paid in so far" : "the amount deposited", { min: 0, above: kind === "fd" })!;
    record.maturityDate = r.date("maturityDate", "the maturity date")!;
    record.maturityAmount = r.money("maturityAmount", "the maturity amount", { min: 0, above: true })!;
    if (kind === "rd") {
      record.installment = r.money("installment", "the monthly installment", { min: 0, above: true })!;
      record.installmentsTotal = r.integer("installmentsTotal", "the number of installments", { min: 1, max: 600 })!;
      record.installmentsPaid = r.integer("installmentsPaid", "the installments paid so far", { min: 0, max: 600 })!;
      if (record.installmentsPaid > record.installmentsTotal) r.fail("installmentsPaid", "More installments are paid than the deposit has.");
    }
    if (record.maturityDate && record.openedOn && record.maturityDate <= record.openedOn) {
      r.fail("maturityDate", "The maturity date must be after the date it was opened.");
    }
  }
  return result(r, record);
}

function readCard(r: Reader, { today }: ValidationContext): Validation<CreditCardRecord> {
  return result(r, {
    id: r.id()!,
    name: r.text("name", "a name", { max: 80 })!,
    institution: r.text("institution", "the issuing bank", { max: 80 })!,
    network: r.code("network", "the card network", values(CARD_NETWORKS))!,
    mask: r.mask("mask")!,
    currency: readCurrency(r),
    limit: r.money("limit", "the credit limit", { min: 0, above: true })!,
    statementDay: r.day("statementDay", "the statement day")!,
    dueDay: r.day("dueDay", "the payment due day")!,
    rewardPoints: r.integer("rewardPoints", "the reward points", { min: 0, max: 1e9, optional: true }) ?? 0,
    autopayFrom: r.ref("autopayFrom", "the account that pays it", { optional: true }),
    openingBalance: r.money("openingBalance", "the amount owed", { min: -MAX_RECORD_AMOUNT })!,
    openingBalanceOn: r.date("openingBalanceOn", "the date of the balance", { notAfter: today })!,
  });
}

function readLoan(r: Reader): Validation<Loan> {
  const rateType = r.code("rateType", "the rate type", values(RATE_TYPES));
  const principal = r.money("principal", "the amount borrowed", { min: 0, above: true });
  const rate = rateType === "Interest-free" ? 0 : r.decimal("rate", "the interest rate", { min: 0, max: 100 });
  const emi = r.money("emi", "the EMI", { min: 0, above: true });
  if (principal && rate !== undefined && emi && emi <= Math.round((principal * rate) / 1200)) {
    r.fail("emi", "The EMI must be more than a month’s interest, or the loan never gets repaid.");
  }
  return result(r, {
    id: r.id()!,
    kind: r.code("kind", "the type of loan", values(LOAN_KINDS))!,
    name: r.text("name", "a name", { max: 80 })!,
    lender: r.text("lender", "the lender", { max: 80 })!,
    mask: r.text("mask", "the loan account number", { max: 24, optional: true }),
    currency: readCurrency(r),
    principal: principal!,
    rate: rate!,
    rateType: rateType!,
    tenureMonths: r.integer("tenureMonths", "the tenure in months", { min: 1, max: 600 })!,
    emi: emi!,
    emiDay: r.day("emiDay", "the EMI day")!,
    firstEmi: r.date("firstEmi", "the date of the first EMI")!,
    debitAccountId: r.ref("debitAccountId", "the account the EMI comes from")!,
    assetId: r.ref("assetId", "what it paid for", { optional: true }),
    note: r.text("note", "the note", { max: 1000, optional: true }),
  });
}

function readHolding(r: Reader, { today }: ValidationContext): Validation<HoldingRecord> {
  return result(r, {
    id: r.id()!,
    assetClass: r.code("assetClass", "the asset class", values(HOLDING_CLASSES))!,
    type: r.text("type", "the type of holding", { max: 60 })!,
    name: r.text("name", "a name", { max: 120 })!,
    symbol: r.text("symbol", "the ticker or folio", { max: 40, optional: true }),
    platform: r.text("platform", "where it is held", { max: 80 })!,
    units: r.decimal("units", "the units", { min: 0, optional: true }),
    avgCost: r.decimal("avgCost", "the average cost", { min: 0, optional: true }),
    price: r.decimal("price", "the latest price", { min: 0, optional: true }),
    invested: r.money("invested", "the amount invested")!,
    current: r.money("current", "the current value")!,
    valuedOn: r.has("valuedOn") ? r.date("valuedOn", "the valuation date", { notAfter: today })! : today,
    dayChangePct: r.decimal("dayChangePct", "the day’s change", { min: -100, max: 1000, optional: true }),
    xirr: r.decimal("xirr", "the XIRR", { min: -100, max: 1000, optional: true }),
    goalId: r.ref("goalId", "a goal", { optional: true }),
    lockIn: r.text("lockIn", "the lock-in", { max: 160, optional: true }),
    note: r.text("note", "the note", { max: 1000, optional: true }),
  });
}

function readAsset(r: Reader, { today }: ValidationContext): Validation<PhysicalAsset> {
  return result(r, {
    id: r.id()!,
    kind: r.code("kind", "the type of asset", values(ASSET_KINDS))!,
    name: r.text("name", "a name", { max: 120 })!,
    detail: r.text("detail", "the description", { max: 300, optional: true }) ?? "",
    acquiredOn: r.date("acquiredOn", "the date you bought it", { notAfter: today })!,
    cost: r.money("cost", "what it cost")!,
    currentValue: r.money("currentValue", "what it is worth now")!,
    valuationNote: r.text("valuationNote", "how you valued it", { max: 300, optional: true }) ?? "",
    loanId: r.ref("loanId", "the loan", { optional: true }),
    policyId: r.ref("policyId", "the policy", { optional: true }),
  });
}

function readPolicy(r: Reader): Validation<Policy> {
  const features = r.raw("features");
  const list = Array.isArray(features) ? features : [];
  if (!blank(features) && !Array.isArray(features)) r.fail("features", "List what the policy covers, one item per line.");
  const cleaned = list.map((f) => (typeof f === "string" ? f.trim() : "")).filter(Boolean);
  if (cleaned.length > 30) r.fail("features", "List at most 30 things it covers.");
  if (cleaned.some((f) => f.length > 200)) r.fail("features", "Keep each item to 200 characters.");
  const startedOn = r.date("startedOn", "the start date");
  const renewsOn = r.date("renewsOn", "the renewal date");
  if (startedOn && renewsOn && renewsOn < startedOn) r.fail("renewsOn", "The renewal date can’t be before the start date.");
  return result(r, {
    id: r.id()!,
    kind: r.code("kind", "the type of policy", values(POLICY_KINDS))!,
    name: r.text("name", "a name", { max: 120 })!,
    insurer: r.text("insurer", "the insurer", { max: 80 })!,
    policyNo: r.text("policyNo", "the policy number", { max: 60, optional: true }) ?? "",
    cover: r.money("cover", "the cover", { min: 0, above: true })!,
    premium: r.money("premium", "the yearly premium")!,
    frequency: r.code("frequency", "who pays the premium", values(POLICY_FREQUENCIES))!,
    startedOn: startedOn!,
    renewsOn: renewsOn!,
    insured: r.text("insured", "who is covered", { max: 160 })!,
    nominee: r.text("nominee", "the nominee", { max: 120, optional: true }),
    assetId: r.ref("assetId", "the asset it covers", { optional: true }),
    payFromId: r.ref("payFromId", "the account that pays it", { optional: true }),
    features: cleaned,
  });
}

function readGoal(r: Reader): Validation<Goal> {
  const raw = r.raw("allocations");
  const allocations: GoalAllocation[] = [];
  if (!blank(raw) && !Array.isArray(raw)) r.fail("allocations", "List the money set aside for this goal.");
  for (const item of Array.isArray(raw) ? raw : []) {
    const ref = isObject(item) && isObject(item.ref) ? item.ref : undefined;
    const amount = isObject(item) ? Number(item.amount) : NaN;
    if (!ref || (ref.kind !== "account" && ref.kind !== "holding") || typeof ref.id !== "string" || !UUID.test(ref.id)) {
      r.fail("allocations", "Choose an account or holding for each amount set aside.");
      continue;
    }
    if (!Number.isFinite(amount) || amount < 0 || amount > MAX_RECORD_AMOUNT) {
      r.fail("allocations", "Enter each amount set aside as a number of 0 or more.");
      continue;
    }
    if (allocations.some((a) => a.ref.id === ref.id)) r.fail("allocations", "Each account or holding can appear once.");
    allocations.push({ ref: { kind: ref.kind, id: ref.id.toLowerCase() }, amount: roundMoney(amount) });
  }
  return result(r, {
    id: r.id()!,
    name: r.text("name", "a name", { max: 80 })!,
    kind: r.code("kind", "the type of goal", values(GOAL_KINDS))!,
    target: r.money("target", "the target amount", { min: 0, above: true })!,
    targetDate: r.date("targetDate", "the target date")!,
    allocations,
    monthlyPlan: r.money("monthlyPlan", "the monthly plan", { min: 0, optional: true }) ?? 0,
    status: r.code("status", "how it is going", values(GOAL_STATUSES), { optional: true }) ?? "on_track",
    note: r.text("note", "the note", { max: 1000, optional: true }) ?? "",
  });
}

function readCommitment(r: Reader, { creating }: ValidationContext): Validation<Commitment> {
  const kind = r.code("kind", "the type of bill", COMMITMENT_KINDS);
  // New bills are scheduled from their first due date. Older ones may have their bills recorded directly.
  const startsOn = r.date("startsOn", "the first due date", { optional: !creating || kind === "card" });
  return result(r, {
    id: r.id()!,
    name: r.text("name", "a name", { max: 80 })!,
    kind: kind!,
    amount: r.money("amount", "the amount")!,
    variable: r.bool("variable", false),
    cadence: r.code("cadence", "how often it is due", values(CADENCES))!,
    day: r.has("day") ? r.day("day", "the due day")! : startsOn ? Number(startsOn.slice(8)) : r.day("day", "the due day")!,
    payFromId: r.ref("payFromId", "the account that pays it")!,
    autopay: r.bool("autopay", false),
    categoryId: r.ref("categoryId", "a category")!,
    link: r.link("link"),
    startsOn,
  });
}

function readTransaction(r: Reader, { today }: ValidationContext): Validation<Transaction> {
  const accountId = r.ref("accountId", "an account");
  const counterpartyId = r.ref("counterpartyId", "the other account", { optional: true });
  if (accountId && counterpartyId === accountId) r.fail("counterpartyId", "Choose a different account to move money to.");
  const amount = r.money("amount", "an amount", { min: -MAX_TRANSACTION_AMOUNT, max: MAX_TRANSACTION_AMOUNT });
  if (amount === 0) r.fail("amount", "Amount must be more than zero.");
  return result(r, {
    id: r.id()!,
    date: r.date("date", "a date", { notAfter: today })!,
    description: r.text("description", "who you paid or who paid you", { max: 200 })!,
    amount: amount!,
    type: r.code("type", "the type", TXN_TYPES)!,
    categoryId: r.ref("categoryId", "a category")!,
    accountId: accountId!,
    counterpartyId,
    method: r.code("method", "how it was paid", METHODS)!,
    commitmentId: r.ref("commitmentId", "the bill", { optional: true }),
    occurrenceId: r.ref("occurrenceId", "the bill", { optional: true }),
    link: r.link("link"),
    note: r.text("note", "the note", { max: 1000, optional: true }),
    source: r.code("source", "the source", ["manual", "imported"] as const, { optional: true }) ?? "manual",
    status: r.code("status", "the status", ["cleared", "pending"] as const, { optional: true }) ?? "cleared",
    importId: r.ref("importId", "the import", { optional: true }),
  });
}

const READERS: { [C in Collection]: (r: Reader, ctx: ValidationContext) => Validation<RecordTypes[C]> } = {
  categories: readCategory,
  accounts: readAccount,
  cards: readCard,
  loans: readLoan,
  holdings: readHolding,
  assets: readAsset,
  policies: readPolicy,
  goals: readGoal,
  commitments: readCommitment,
  transactions: readTransaction,
};

/**
 * Checks a whole record of `collection` and returns it cleaned (trimmed text,
 * money rounded to paise, unknown fields dropped), or a message per field.
 * Clients call it before sending a command; the server calls it again.
 */
export function validateRecord<C extends Collection>(collection: C, input: unknown, ctx: ValidationContext): Validation<RecordTypes[C]> {
  if (!isObject(input)) return { ok: false, errors: { record: "Send the record as a JSON object." } };
  return READERS[collection](reader(input), ctx);
}

/** Whether another of the user's categories already has this name, ignoring case. Names must be unique. */
export function categoryNameTaken(categories: readonly Pick<Category, "id" | "name">[], category: Pick<Category, "id" | "name">): boolean {
  const name = category.name.trim().toLowerCase();
  return categories.some((other) => other.id !== category.id && other.name.trim().toLowerCase() === name);
}

/** The first message of a failed validation, for a single-line error. */
export function firstError(errors: FieldErrors): string {
  return Object.values(errors).find(Boolean) ?? "Check the highlighted fields.";
}

/* ───────────── Editing rules ───────────── */

/**
 * Fields of an imported transaction (from a bank statement) and of a bill
 * payment that the user may still change. Amount, date and account come from
 * the statement or the bill.
 */
export const LOCKED_TRANSACTION_EDITABLE: readonly (keyof Transaction)[] = ["categoryId", "note"];

/** Fields the server sets: a client never changes them. */
export const SERVER_FIELDS: Partial<Record<Collection, readonly string[]>> = {
  transactions: ["source", "status", "importId"],
};

/* ───────────── Deleting ───────────── */

const plural = (n: number, noun: string) => `${n} ${n === 1 ? noun : noun.endsWith("y") ? `${noun.slice(0, -1)}ies` : `${noun}s`}`;
const linkedTo = (ref: EntityRef | undefined, kind: EntityKind, id: string) => ref?.kind === kind && ref.id === id;

/**
 * Why a record can't be deleted yet: other records still use it. Undefined
 * when it can go. The client asks before offering the delete, and the server
 * asks again before it deletes.
 */
export function deleteBlocker(data: WorkspaceData, collection: Collection, id: string): string | undefined {
  const uses: string[] = [];
  const count = (n: number, noun: string) => n && uses.push(plural(n, noun));
  const t = data.transactions;
  switch (collection) {
    case "accounts":
    case "cards": {
      const kind = collection === "cards" ? "card" : "account";
      count(t.filter((x) => x.accountId === id || x.counterpartyId === id || linkedTo(x.link, kind, id)).length, "transaction");
      count(data.loans.filter((l) => l.debitAccountId === id).length, "loan");
      count(data.commitments.filter((c) => c.payFromId === id || linkedTo(c.link, kind, id)).length, "bill");
      count(data.sips.filter((s) => s.debitAccountId === id).length, "SIP");
      count(data.policies.filter((p) => p.payFromId === id).length, "insurance policy");
      count(data.cards.filter((c) => c.autopayFrom === id).length, "card autopay");
      count(data.goals.filter((g) => g.allocations.some((a) => a.ref.id === id)).length, "goal");
      break;
    }
    case "categories":
      count(t.filter((x) => x.categoryId === id).length, "transaction");
      count(data.commitments.filter((c) => c.categoryId === id).length, "bill");
      break;
    case "loans":
      count(t.filter((x) => linkedTo(x.link, "loan", id)).length, "transaction");
      count(data.commitments.filter((c) => linkedTo(c.link, "loan", id)).length, "bill");
      count(data.assets.filter((a) => a.loanId === id).length, "asset");
      break;
    case "holdings":
      count(t.filter((x) => linkedTo(x.link, "holding", id)).length, "transaction");
      count(data.commitments.filter((c) => linkedTo(c.link, "holding", id)).length, "bill");
      count(data.sips.filter((s) => s.holdingId === id).length, "SIP");
      count(data.goals.filter((g) => g.allocations.some((a) => a.ref.id === id)).length, "goal");
      break;
    case "assets":
      count(t.filter((x) => linkedTo(x.link, "asset", id)).length, "transaction");
      count(data.commitments.filter((c) => linkedTo(c.link, "asset", id)).length, "bill");
      count(data.loans.filter((l) => l.assetId === id).length, "loan");
      count(data.policies.filter((p) => p.assetId === id).length, "policy");
      break;
    case "policies":
      count(t.filter((x) => linkedTo(x.link, "policy", id)).length, "transaction");
      count(data.commitments.filter((c) => linkedTo(c.link, "policy", id)).length, "bill");
      count(data.assets.filter((a) => a.policyId === id).length, "asset");
      break;
    case "goals":
      count(t.filter((x) => linkedTo(x.link, "goal", id)).length, "transaction");
      count(data.commitments.filter((c) => linkedTo(c.link, "goal", id)).length, "bill");
      count(data.cashAccounts.filter((a) => a.goalId === id).length, "account");
      count(data.holdings.filter((h) => h.goalId === id).length, "holding");
      break;
    case "transactions": {
      const txn = t.find((x) => x.id === id);
      if (txn && txn.source !== "manual") {
        return txn.importId
          ? "Transactions from a statement you imported can’t be deleted one at a time. Undo the whole import from Import statements, or recategorise them."
          : "Transactions from a bank statement can’t be deleted. You can recategorise them or add a note.";
      }
      break;
    }
    case "commitments":
      break;
  }
  if (!uses.length) return undefined;
  const list = uses.length > 1 ? `${uses.slice(0, -1).join(", ")} and ${uses[uses.length - 1]}` : uses[0];
  return `This ${RECORD_NOUNS[collection]} is used by ${list}. Delete or change those first.`;
}
