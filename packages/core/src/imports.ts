/**
 * Statement imports (CONSTITUTION.md, Articles 2, 3, 7 and 12): reading a
 * bank, card or wallet statement the user uploaded, whatever its layout, and
 * turning it into their records.
 *
 *   1. `imports.upload` (`POST /api/v1/imports`) reads the file into tables of
 *      text (`ImportFile`) and stores it as a draft, with a first plan from
 *      `detectLayout`.
 *   2. `imports.chat` (`POST /api/v1/imports/<id>/chat`) runs the import
 *      agent. It reads `describeImportFile`, refines the plan (how to read the
 *      rows, which of the user's accounts each source in the file is, which
 *      category each tag or payee gets), checks every change with
 *      `summarizeImport`, and asks the user whatever it can't tell.
 *   3. The client runs `planImport` to show each row as it will be saved. The
 *      user leaves rows out or recategorises them, then confirms.
 *   4. `imports.commit` sends the plan and the ids the client made. The server
 *      runs `planImport` again on the stored file, validates every record with
 *      `validateRecord`, and stores them all at once.
 *   5. `imports.delete` undoes the whole import, `imports.restore` brings it back.
 *
 * Everything here is pure, so one file and one plan give the same records on
 * the server, the web client and the phone apps.
 */
import { diffDays, fromUTC, toUTC } from "./format";
import { fromMinorUnits, toMinorUnits } from "./money";
import { firstError, validateRecord, type CashAccountRecord, type CreditCardRecord, type FieldErrors, type Validation } from "./records";
import type { Category, CategoryGroup, CreditCard, ISODate, PaymentMethod, Transaction, TxnType } from "./types";
import type { WorkspaceData } from "./workspace";

/* ───────────── The file ───────────── */

/** One table read from an uploaded file: every cell as the text the file shows. */
export interface ImportTable {
  name: string;
  rows: string[][];
}

/** How the server read the file. Open (Article 5): show an unknown code as "File". */
export type ImportFormat = "csv" | "xlsx" | "html" | "xml" | "ofx" | "json" | "pdf" | "image";

export interface ImportFile {
  fileName: string;
  format: ImportFormat;
  tables: ImportTable[];
  /** Transcribed from a PDF or a picture by a model rather than parsed, so its figures need a closer look. */
  readByModel?: boolean;
}

/** Largest file the server reads, and most rows it keeps. */
export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 20_000;

/* ───────────── The plan ───────────── */

export type DateOrder = "DMY" | "MDY" | "YMD";

/** Which columns hold what. Columns and rows count from 0. */
export interface ImportLayout {
  /** The table that holds the transactions. */
  table: number;
  /** The header row. Transactions are the rows below it. */
  headerRow: number;
  date: number;
  /** How numeric dates are written. Indian statements write day first. */
  dateOrder: DateOrder;
  /** Columns joined to make the description, such as narration and remarks. */
  description: number[];
  /** One signed amount column… */
  amount?: number;
  /** …or a money-out column and a money-in column. */
  debit?: number;
  credit?: number;
  /** A column that says Dr or Cr beside an unsigned amount. */
  drCr?: number;
  /** The file shows money out as positive, as many card statements do. */
  invertSign?: boolean;
  /** A column naming the user's account each row belongs to, as wallet apps such as Paytm and Google Pay give. */
  account?: number;
  /** A category or tag the file gives each row. */
  category?: number;
  reference?: number;
  /** The running balance after each row. */
  balance?: number;
  /** Columns kept as the transaction's note. */
  note?: number[];
}

export type ImportAccountType = "savings" | "current" | "cash" | "wallet" | "card";

/** What a source in the file (an account label) becomes. */
export type AccountTarget =
  | { action: "existing"; id: string }
  | {
      action: "create";
      type: ImportAccountType;
      name: string;
      institution: string;
      /** Last 4 digits. Cards need them. */
      mask?: string;
      /** The balance before the first imported row. Defaults to what the balance column implies, or zero. */
      openingBalance?: number;
      /** Cards only. */
      network?: CreditCard["network"];
      limit?: number;
      statementDay?: number;
      dueDay?: number;
    }
  | { action: "skip" };

/** A category the import adds. Plans refer to it as `new:<key>`. */
export interface NewImportCategory {
  key: string;
  name: string;
  group: CategoryGroup;
}

/**
 * Rows that move money between the user's own accounts, such as topping up a
 * wallet or paying a card bill. A row matches by its tag or its description.
 */
export interface TransferRule {
  /** The row's category tag, ignoring case. */
  tag?: string;
  /** Text in the row's description, ignoring case. */
  contains?: string;
  /** The other account: a source label in `accounts`, or the id of one of the user's accounts or cards. */
  counterpart: string;
  /** For files that leave transfers unsigned: `out` means money left the row's account. */
  direction?: "out" | "in";
}

export interface RowOverride {
  /** Leave the row out (true) or bring a duplicate back in (false). */
  skip?: boolean;
  /** A category id, or `new:<key>`. */
  categoryId?: string;
}

/** How to turn a file into records. The import agent builds it and the user confirms it. */
export interface ImportPlan {
  layout: ImportLayout;
  /** The source label of every row when the layout has no account column. */
  defaultAccount?: string;
  /** Each source label in the file, and what it becomes. */
  accounts: Record<string, AccountTarget>;
  newCategories?: NewImportCategory[];
  /** Category for each tag in the category column: a category id or `new:<key>`. */
  tags?: Record<string, string>;
  /** Category for each payee, by `payeeKey`. */
  payees?: Record<string, string>;
  transfers?: TransferRule[];
  /** Categories for rows nothing else files. */
  fallback?: { expense?: string; income?: string };
  /** How rows were paid when the row doesn't say. Defaults to UPI. */
  method?: PaymentMethod;
  /** Changes the user made to single rows, by row index. */
  rows?: Record<string, RowOverride>;
}

/** `imports.commit`'s body: the confirmed plan, and an id for every record it creates (`ImportPreview.newIds`). */
export interface ImportCommit {
  plan: ImportPlan;
  ids: Record<string, string>;
}

/** Everything one import adds. */
export interface ImportRecords {
  accounts: CashAccountRecord[];
  cards: CreditCardRecord[];
  categories: Category[];
  transactions: Transaction[];
}

export const EMPTY_IMPORT_RECORDS: ImportRecords = { accounts: [], cards: [], categories: [], transactions: [] };

export type ImportStatus = "draft" | "committed";

/** An import as `GET /api/v1/imports` lists it. */
export interface ImportSummary {
  id: string;
  fileName: string;
  format: ImportFormat;
  status: ImportStatus;
  /** Timestamps (Article 6). */
  createdAt: string;
  committedAt?: string;
  /** Committed imports: how many transactions it added. */
  transactionCount?: number;
  rowCount: number;
  readByModel?: boolean;
}

/** `GET /api/v1/imports/<id>`: the import, its file and its plan. */
export interface ImportDetail extends ImportSummary {
  file: ImportFile;
  plan: ImportPlan;
}

/* ───────────── The import agent's tools (Article 12) ───────────── */

/** Tool names, which are also the `tool-<name>` part types in the message stream. */
export const IMPORT_AGENT_TOOLS = {
  updatePlan: "updatePlan",
  categorisePayees: "categorisePayees",
  askUser: "askUser",
  createAccount: "createAccount",
  proposeImport: "proposeImport",
} as const;

/** `askUser` input: questions the agent can't answer from the file. The client shows them as a form. */
export interface ImportQuestion {
  id: string;
  question: string;
  /** What the agent saw that raised it: counts, dates, amounts. */
  detail?: string | null;
  /** None, or none sent: the user answers in their own words. */
  options?: { id: string; label: string; detail?: string | null }[] | null;
  /** More than one option may be chosen. */
  multiple?: boolean | null;
  /** The user may answer in their own words as well as choose. */
  allowText?: boolean | null;
}

export interface ImportQuestions {
  questions: ImportQuestion[];
}

/** `askUser` output, which the client sends back once the user has answered. */
export type ImportAnswers =
  | { status: "answered"; answers: { id: string; choices: string[]; text?: string }[] }
  /** The user wrote a message instead of answering. */
  | { status: "superseded" };

/**
 * `createAccount` input: an account or card the statement names that the user
 * doesn't have yet. The client offers its own form for adding one, filled in
 * with these details, so the user adds it as they would any account; the
 * source's rows then go to it.
 */
export interface ImportNewAccount {
  /** The source whose rows go to the account, exactly as the plan labels it. */
  label: string;
  type: ImportAccountType;
  name: string;
  /** The bank, app or issuer. */
  institution?: string | null;
  /** Last 4 digits. */
  mask?: string | null;
  /** Cards only. */
  network?: CreditCard["network"] | null;
  /** What the agent saw: rows, totals, dates. */
  detail?: string | null;
}

/** `createAccount` output, which the client sends once the user has added the account (and the server has it), or decided against it. */
export type ImportNewAccountOutcome =
  /** `id` is the account's or card's, added through `/api/v1` like any other. */
  | { status: "created"; id: string; name: string }
  /** Leave the source's rows out. */
  | { status: "skipped" }
  /** The user wrote a message instead. */
  | { status: "superseded" };

/**
 * How the user's answer to `createAccount` settles its source: the account
 * they added, or the rows left out. Undefined when it settles nothing: they
 * wrote instead, or the id isn't one of their accounts or cards.
 */
export function newAccountPatch(
  account: Pick<ImportNewAccount, "label">,
  outcome: ImportNewAccountOutcome,
  data: Pick<WorkspaceData, "cashAccounts" | "cards">,
): ImportPlanPatch | undefined {
  if (outcome.status === "skipped") return { accounts: { [account.label]: { action: "skip" } } };
  if (outcome.status !== "created") return undefined;
  const theirs = data.cashAccounts.some((a) => a.id === outcome.id) || data.cards.some((c) => c.id === outcome.id);
  return theirs ? { accounts: { [account.label]: { action: "existing", id: outcome.id } } } : undefined;
}

/**
 * Data parts `imports.chat` streams beside the agent's messages, by name
 * (`data-<name>`). Clients ignore names they don't know (Article 5).
 * - `plan`: transient (never kept in the conversation). Sent each time the
 *   agent stores the plan, so a client can run `planImport` on it and show
 *   where every row stands as the plan changes, without asking for the
 *   import again.
 */
// A type, not an interface: stream libraries take data types as string-keyed records.
export type ImportStreamData = {
  plan: ImportPlan;
};

/** `proposeImport` input: the plan is stored with the import; this says what the agent wants checked. */
export interface ImportProposal {
  summary: string;
}

/** `proposeImport` output. */
export type ImportProposalOutcome =
  | { status: "imported"; transactions: number; duplicatesSkipped: number; accountsCreated: number; categoriesCreated: number }
  | { status: "changes-requested"; request: string }
  | { status: "dismissed" }
  | { status: "superseded" };

/* ───────────── Reading text tables ───────────── */

const DELIMITERS = [",", "\t", ";", "|"];

/** The delimiter that splits the first lines into the most consistent number of cells. */
function sniffDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 40);
  let best = ",";
  let bestScore = 0;
  for (const d of DELIMITERS) {
    const counts = lines.map((line) => {
      let n = 0;
      let quoted = false;
      for (const ch of line) {
        if (ch === '"') quoted = !quoted;
        else if (ch === d && !quoted) n += 1;
      }
      return n;
    });
    const freq = new Map<number, number>();
    for (const c of counts) if (c > 0) freq.set(c, (freq.get(c) ?? 0) + 1);
    const [mode, lines2] = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [0, 0];
    const score = lines2 * Math.min(mode, 12);
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

/** Rows of a CSV, TSV or other delimited text, with quoted cells (RFC 4180). The delimiter is detected when not given. */
export function parseDelimited(text: string, delimiter?: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const d = delimiter ?? sniffDelimiter(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"' && !cell.trim()) {
      quoted = true;
      cell = "";
    } else if (ch === d) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.replace(/\s+/g, " ").trim()));
}

/* ───────────── Amounts and dates ───────────── */

const roundMoney = (n: number) => fromMinorUnits(toMinorUnits(n));
/** The largest single transaction `validateRecord` accepts: ₹10 crore. */
const MAX_TRANSACTION = 1e8;

/**
 * An amount as statements write it: "1,23,456.78", "-155.00", "+69.00",
 * "(1,234.00)", "1,234.00 Dr", "₹ 500", "Rs. 99". Undefined when the cell
 * holds no amount.
 */
export function parseAmount(text: string): number | undefined {
  let s = text.trim();
  if (!s || /^[-–—]+$/.test(s)) return undefined;
  let sign = 1;
  const dr = /\s*(dr|debit)\.?$/i;
  const cr = /\s*(cr|credit)\.?$/i;
  if (dr.test(s)) {
    sign = -1;
    s = s.replace(dr, "");
  } else if (cr.test(s)) s = s.replace(cr, "");
  s = s.replace(/₹|rs\.?|inr|\$|usd/gi, "").replace(/[\s, ']/g, "");
  if (s.startsWith("(") && s.endsWith(")")) {
    sign = -sign;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    sign = -sign;
    s = s.slice(1);
  } else if (s.startsWith("+")) s = s.slice(1);
  if (s.endsWith("-")) {
    sign = -sign;
    s = s.slice(0, -1);
  }
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(s)) return undefined;
  const n = Number(s);
  if (!Number.isFinite(n) || n > 1e13) return undefined;
  return roundMoney(sign * n);
}

const MONTH_NUMBERS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};
const DAY_MS = 86_400_000;
/** Day 0 of Excel's 1900 date system. */
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

function ymd(y: number, m: number, d: number): ISODate | undefined {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2200) return undefined;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return fromUTC(toUTC(iso)) === iso ? iso : undefined;
}

const fullYear = (y: string) => (y.length === 4 ? Number(y) : Number(y) + (Number(y) < 70 ? 2000 : 1900));

/**
 * A calendar date as statements write it: "11/12/2026", "11-12-26",
 * "2026-12-11", "11 Dec 2026", "11-Dec-26", "Dec 11, 2026", "20261211", an
 * Excel day number, with or without a time after it. `order` settles numeric
 * dates such as 03/04/2026.
 */
export function parseStatementDate(text: string, order: DateOrder = "DMY"): ISODate | undefined {
  const s = text.trim().replace(/\s+/g, " ").replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,? /i, "");
  if (!s) return undefined;
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    return serial > 20_000 && serial < 80_000 ? fromUTC(EXCEL_EPOCH + serial * DAY_MS) : undefined;
  }
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[ T,])/.exec(s);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^((?:19|20)\d{2})(\d{2})(\d{2})(?:$|[ T]|\d{4,6}|\[)/.exec(s);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:$|[ T,])/.exec(s);
  if (m) {
    const [a, b, y] = [+m[1], +m[2], fullYear(m[3])];
    if (order === "YMD") return undefined;
    return order === "MDY" ? ymd(y, a, b) : ymd(y, b, a);
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)?[ \-/.]?([A-Za-z]{3,9})\.?[ \-/.,]*(\d{4}|\d{2})(?:$|[ T,])/.exec(s);
  if (m && MONTH_NUMBERS[m[2].toLowerCase()]) return ymd(fullYear(m[3]), MONTH_NUMBERS[m[2].toLowerCase()], +m[1]);
  m = /^([A-Za-z]{3,9})\.?[ \-](\d{1,2})(?:st|nd|rd|th)?,?[ \-](\d{4}|\d{2})(?:$|[ T,])/.exec(s);
  if (m && MONTH_NUMBERS[m[1].toLowerCase()]) return ymd(fullYear(m[3]), MONTH_NUMBERS[m[1].toLowerCase()], +m[2]);
  return undefined;
}

/** Whether numeric dates in these cells put the day first. Day first unless a cell proves otherwise, as Indian statements do. */
export function detectDateOrder(values: readonly string[]): DateOrder {
  let dayFirst = 0;
  let monthFirst = 0;
  for (const v of values) {
    if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(v.trim())) return "YMD";
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(v.trim());
    if (!m) continue;
    if (+m[1] > 12) dayFirst += 1;
    if (+m[2] > 12) monthFirst += 1;
  }
  return monthFirst > dayFirst ? "MDY" : "DMY";
}

/* ───────────── Payees ───────────── */

const NARRATION_PREFIX =
  /^(paid to|payment to|payment for|money sent to|sent to|received from|money received from|refund from|transfer to|transfer from|bill payment for|booking for|recharge (?:of|for)|purchase at|automatic payment (?:of ₹?[\d,.]+ )?(?:set ?up )?for|automatic add money (?:set ?up )?for|money added to)\s+/i;
const RAIL = /^(upi|imps|neft|rtgs|ach|nach|ecs|pos|atm|mmt|bil|inf|inft|trf|ift|to transfer|by transfer|by clg|clg)(?=[/:\- ])/i;
const RAIL_NOISE = /^(upi|dr|cr|p2a|p2m|pay|payment|collect|imps|neft|rtgs|ach|nach|ecs|pos|mmt|bil|inf|inft|trf|onl|ib|na|null|sent|received|from|to|transfer|by|clg|upiintent|upi intent)$/i;
const BANK_CODE = /^[A-Z]{4}0[A-Z0-9]{6}$|^[A-Z]{4}$/;

function titleCase(s: string): string {
  if (s !== s.toUpperCase() || !/[A-Z]/.test(s)) return s;
  return s.toLowerCase().replace(/(^|[\s(&/-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
}

/**
 * Who was paid or who paid, out of a statement's narration: "Paid to Dus
 * Minute" is "Dus Minute", "UPI/DR/412345678901/SWIGGY/YESB/swiggy@ybl/Pay"
 * is "Swiggy".
 */
export function payeeOf(description: string): string {
  let s = description.replace(/\s+/g, " ").trim();
  if (!s) return "";
  if (RAIL.test(s)) {
    const tokens = s.split(/[/:]|-(?=\S)|\s-\s/).map((t) => t.trim()).filter(Boolean);
    const named = tokens.find((t) => /[a-z]{3,}/i.test(t) && !t.includes("@") && !RAIL_NOISE.test(t) && !BANK_CODE.test(t) && !/\d{5,}/.test(t));
    const vpa = tokens.find((t) => t.includes("@"));
    s = named ?? (vpa ? vpa.split("@")[0] : s);
  }
  s = s.replace(NARRATION_PREFIX, "");
  s = s.replace(/\s+[\w.-]+@[\w.-]+(\s+on \w+)?$/i, "").replace(/\s+\d{6,}$/, "").replace(/\s{2,}/g, " ").trim();
  return titleCase(s).slice(0, 120) || titleCase(description.trim()).slice(0, 120);
}

/** Words that don't tell payees apart, by their first six letters. */
const LEGAL = new Set(["pvt", "privat", "ltd", "limite", "llp", "inc", "co", "compan", "the", "india", "servic", "ms", "m s"]);

/** A payee's grouping key: "Compass India Food Servic" and "COMPASS INDIA FOOD SERVICES" share one. */
export function payeeKey(payee: string): string {
  const words = payee
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(" ")
    .map((w) => w.slice(0, 6))
    .filter((w) => w && !LEGAL.has(w) && !/^\d+$/.test(w));
  return words.slice(0, 3).join(" ");
}

/* ───────────── Profiling a file ───────────── */

const HEADER_WORDS: { field: keyof ImportLayout | "time"; pattern: RegExp }[] = [
  { field: "date", pattern: /^(txn\.? ?|tran\.? ?|trans\.? ?|transaction |posting |post |book(ing)? )?date$|^date( of transaction)?$|^dt$/i },
  { field: "description", pattern: /^(narration|description|particulars|transaction details|details|transaction description|remarks|merchant( name)?|payee|name|memo)$/i },
  { field: "debit", pattern: /^(withdrawal|withdrawals|debit|debits|dr|money out|paid out|withdrawal amt\.?|withdrawal amount|debit amount|debit amt\.?|amount debited)( \(.*\))?$/i },
  { field: "credit", pattern: /^(deposit|deposits|credit|credits|cr|money in|paid in|deposit amt\.?|deposit amount|credit amount|credit amt\.?|amount credited)( \(.*\))?$/i },
  { field: "amount", pattern: /^(amount|amt|transaction amount|txn amount|amount \(.*\)|amount\(.*\)|value|inr amount)$/i },
  { field: "drCr", pattern: /^(dr ?\/ ?cr|cr ?\/ ?dr|debit ?\/ ?credit|credit ?\/ ?debit|txn type|dr\/cr indicator|type)$/i },
  { field: "balance", pattern: /balance/i },
  { field: "account", pattern: /^(your account|account|account name|from account|paid (from|via)|payment source|source|instrument|wallet|payment mode)$/i },
  { field: "category", pattern: /^(tags?|category|categories|label|labels)$/i },
  { field: "reference", pattern: /(ref(erence)?\.?( no\.?| number| id)?|utr|chq\.? ?\/? ?ref\.? ?no\.?|cheque( no\.?)?|transaction id|txn id|order id|upi ref no\.?)$/i },
  { field: "note", pattern: /^(remarks?|comments?|notes?)$/i },
  { field: "time", pattern: /^(time|txn time|transaction time)$/i },
];

type ColumnKind = "date" | "amount" | "text" | "empty";

export interface ColumnProfile {
  index: number;
  header: string;
  /** Share of data rows with a value. */
  filled: number;
  kind: ColumnKind;
  samples: string[];
  /** Every value and how often it occurs, for columns with few distinct values (accounts, tags, Dr/Cr). */
  values?: { value: string; count: number }[];
}

const nonEmpty = (row: readonly string[]) => row.filter((c) => c.trim()).length;

function headerScore(row: readonly string[]): number {
  let score = 0;
  const seen = new Set<string>();
  for (const cell of row) {
    const hit = HEADER_WORDS.find((h) => h.pattern.test(cell.trim()));
    if (hit && !seen.has(hit.field)) {
      seen.add(hit.field);
      score += hit.field === "date" || hit.field === "amount" || hit.field === "debit" || hit.field === "credit" || hit.field === "description" ? 2 : 1;
    }
  }
  return score;
}

/** The likeliest header row among the first rows of a table. */
export function guessHeaderRow(table: ImportTable): number {
  let best = 0;
  let bestScore = -1;
  table.rows.slice(0, 60).forEach((row, i) => {
    if (nonEmpty(row) < 2) return;
    const score = headerScore(row);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  if (bestScore > 0) return best;
  // No header words: the row before the first one with a date in it.
  const firstData = table.rows.findIndex((row) => row.some((c) => parseStatementDate(c)) && row.some((c) => parseAmount(c) !== undefined && !parseStatementDate(c)));
  return Math.max(0, firstData - 1);
}

const SAMPLE_ROWS = 2000;
const MAX_DISTINCT = 25;

function profileColumns(table: ImportTable, headerRow: number): ColumnProfile[] {
  const header = table.rows[headerRow] ?? [];
  const data = table.rows.slice(headerRow + 1, headerRow + 1 + SAMPLE_ROWS).filter((r) => nonEmpty(r) > 1);
  const width = Math.max(header.length, ...data.slice(0, 200).map((r) => r.length), 0);
  const columns: ColumnProfile[] = [];
  for (let index = 0; index < width; index += 1) {
    const cells = data.map((r) => (r[index] ?? "").trim()).filter(Boolean);
    const dates = cells.filter((c) => parseStatementDate(c)).length;
    const amounts = cells.filter((c) => parseAmount(c) !== undefined).length;
    const kind: ColumnKind = !cells.length ? "empty" : dates / cells.length > 0.8 ? "date" : amounts / cells.length > 0.8 ? "amount" : "text";
    const counts = new Map<string, number>();
    for (const c of cells) counts.set(c, (counts.get(c) ?? 0) + 1);
    const few = counts.size <= MAX_DISTINCT && cells.length > counts.size;
    columns.push({
      index,
      header: (header[index] ?? "").trim(),
      filled: data.length ? Math.round((cells.length / data.length) * 100) / 100 : 0,
      kind,
      samples: [...new Set(cells)].slice(0, 3),
      ...(few && kind !== "amount" && kind !== "date" && { values: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count })) }),
    });
  }
  return columns;
}

/** The table that most looks like a list of transactions. */
function transactionTable(file: ImportFile): number {
  let best = 0;
  let bestScore = -1;
  file.tables.forEach((table, i) => {
    const header = guessHeaderRow(table);
    const rows = table.rows.length - header - 1;
    const score = headerScore(table.rows[header] ?? []) * 1000 + Math.min(rows, 999);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

/**
 * How to read the file, guessed from its header names and its values. The
 * agent checks it against the file and corrects it; undefined when no table
 * has both dates and amounts.
 */
export function detectLayout(file: ImportFile): ImportLayout | undefined {
  if (!file.tables.length) return undefined;
  const table = transactionTable(file);
  const headerRow = guessHeaderRow(file.tables[table]);
  const columns = profileColumns(file.tables[table], headerRow);
  const byHeader = (field: (typeof HEADER_WORDS)[number]["field"], kinds?: ColumnKind[]) =>
    columns.find((c) => HEADER_WORDS.find((h) => h.field === field)!.pattern.test(c.header) && (!kinds || kinds.includes(c.kind)))?.index;

  const date = byHeader("date", ["date"]) ?? byHeader("date") ?? columns.find((c) => c.kind === "date")?.index;
  const debit = byHeader("debit", ["amount", "empty", "text"]);
  const credit = byHeader("credit", ["amount", "empty", "text"]);
  const balance = byHeader("balance");
  const twoColumns = debit !== undefined && credit !== undefined;
  const amount = twoColumns ? undefined : (byHeader("amount", ["amount", "text"]) ?? columns.find((c) => c.kind === "amount" && c.index !== balance)?.index);
  if (date === undefined || (amount === undefined && !twoColumns)) return undefined;

  const taken = new Set([date, debit, credit, amount, balance].filter((i): i is number => i !== undefined));
  const description =
    byHeader("description") ??
    columns
      .filter((c) => c.kind === "text" && !taken.has(c.index))
      .sort((a, b) => b.samples.join("").length - a.samples.join("").length)[0]?.index;
  const account = byHeader("account");
  const note = columns.filter((c) => HEADER_WORDS.find((h) => h.field === "note")!.pattern.test(c.header) && c.index !== description && c.filled > 0).map((c) => c.index);
  const drCr = amount !== undefined ? columns.find((c) => HEADER_WORDS.find((h) => h.field === "drCr")!.pattern.test(c.header) && c.values?.every((v) => /^(d|c|dr|cr|debit|credit)\.?$/i.test(v.value)))?.index : undefined;
  const rows = file.tables[table].rows.slice(headerRow + 1, headerRow + 1 + SAMPLE_ROWS);

  return {
    table,
    headerRow,
    date,
    dateOrder: detectDateOrder(rows.map((r) => r[date] ?? "")),
    description: description === undefined ? [] : [description],
    ...(amount !== undefined && { amount }),
    ...(twoColumns && { debit, credit }),
    ...(drCr !== undefined && { drCr }),
    ...(account !== undefined && { account }),
    ...(byHeader("category") !== undefined && { category: byHeader("category") }),
    ...(byHeader("reference") !== undefined && { reference: byHeader("reference") }),
    ...(balance !== undefined && { balance }),
    ...(note.length > 0 && { note }),
  };
}

/** A first plan for a newly uploaded file: the detected layout and nothing decided yet. */
export function initialPlan(file: ImportFile): ImportPlan {
  return {
    layout: detectLayout(file) ?? { table: 0, headerRow: 0, date: 0, dateOrder: "DMY", description: [] },
    accounts: {},
  };
}

/** Email addresses and long numbers, such as phone and account numbers, kept to their last digits. */
export function redact(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/\d{8,}/g, (digits) => `…${digits.slice(-4)}`);
}

export interface ImportFileDescription {
  fileName: string;
  format: ImportFormat;
  readByModel: boolean;
  tables: { index: number; name: string; rows: number; columns: number }[];
  /** Lines that aren't transactions: the statement's heading, account details, a summary sheet. */
  details: string[];
  /** The table the detected layout reads. */
  table: number;
  headerRow: number;
  columns: ColumnProfile[];
  /** The first and last few data rows, as the file shows them. */
  sample: { row: number; cells: string[] }[];
}

/**
 * The file as the import agent sees it: enough to work out its layout and its
 * sources, a few thousand tokens however long the statement is. Emails and
 * long numbers are shortened (`redact`); the model doesn't need them.
 */
export function describeImportFile(file: ImportFile, layout?: ImportLayout): ImportFileDescription {
  const tableIndex = layout?.table ?? transactionTable(file);
  const table = file.tables[tableIndex] ?? { name: "", rows: [] };
  const headerRow = layout?.headerRow ?? guessHeaderRow(table);
  const clip = (cells: readonly string[]) => cells.map((c) => redact(c).slice(0, 70));
  const details = [
    ...table.rows.slice(0, headerRow).filter((r) => nonEmpty(r)).slice(-15).map((r) => clip(r).filter(Boolean).join(" | ")),
    ...file.tables
      .filter((_, i) => i !== tableIndex)
      .flatMap((t) => t.rows.filter((r) => nonEmpty(r)).slice(0, 30).map((r) => `${t.name}: ${clip(r).filter(Boolean).join(" | ")}`)),
  ].slice(0, 30);
  const dataRows = table.rows.map((cells, row) => ({ row, cells })).slice(headerRow + 1).filter((r) => nonEmpty(r.cells) > 1);
  const sample = dataRows.length <= 6 ? dataRows : [...dataRows.slice(0, 4), ...dataRows.slice(-2)];
  return {
    fileName: file.fileName,
    format: file.format,
    readByModel: Boolean(file.readByModel),
    tables: file.tables.map((t, index) => ({ index, name: t.name, rows: t.rows.length, columns: Math.max(0, ...t.rows.slice(0, 50).map((r) => r.length)) })),
    details,
    table: tableIndex,
    headerRow,
    columns: profileColumns(table, headerRow).map((c) => ({ ...c, header: redact(c.header), samples: c.samples.map((s) => redact(s).slice(0, 40)), ...(c.values && { values: c.values.map((v) => ({ value: redact(v.value).slice(0, 60), count: v.count })) }) })),
    sample: sample.map((r) => ({ row: r.row, cells: clip(r.cells) })),
  };
}

/* ───────────── Matching sources to the user's accounts ───────────── */

const INSTITUTIONS: [RegExp, string][] = [
  [/icici/i, "icici"],
  [/hdfc/i, "hdfc"],
  [/\bsbi\b|state bank/i, "sbi"],
  [/axis/i, "axis"],
  [/kotak/i, "kotak"],
  [/yes ?bank/i, "yes"],
  [/idfc/i, "idfc"],
  [/indusind/i, "indusind"],
  [/\bpnb\b|punjab national/i, "pnb"],
  [/baroda|\bbob\b/i, "bob"],
  [/canara/i, "canara"],
  [/union bank/i, "union"],
  [/federal|\bfi\b/i, "federal"],
  [/\bau\b/i, "au"],
  [/\brbl\b/i, "rbl"],
  [/bandhan/i, "bandhan"],
  [/citi/i, "citi"],
  [/hsbc/i, "hsbc"],
  [/standard chartered/i, "sc"],
  [/amex|american express/i, "amex"],
  [/paytm/i, "paytm"],
  [/airtel/i, "airtel"],
  [/jupiter/i, "jupiter"],
  [/amazon/i, "amazon"],
  [/phonepe/i, "phonepe"],
  [/mobikwik/i, "mobikwik"],
];
const WALLET = /upi lite|wallet|paytm balance|amazon pay|mobikwik|freecharge|phonepe wallet|prepaid/i;
const CARD = /credit card|\bcc\b|card/i;

export interface AccountCandidate {
  id: string;
  name: string;
  /** Why it may be this account. */
  why: string[];
  score: number;
}

/** The user's accounts and cards that a source label in a file may mean, most likely first. */
export function accountCandidates(data: Pick<WorkspaceData, "cashAccounts" | "cards">, label: string): AccountCandidate[] {
  const banks = INSTITUTIONS.filter(([re]) => re.test(label)).map(([, key]) => key);
  const digits = /(\d{2,4})\D*$/.exec(label)?.[1];
  const saysCard = CARD.test(label) && !WALLET.test(label);
  const saysWallet = WALLET.test(label);
  const options = [
    ...data.cashAccounts.filter((a) => a.kind !== "fd" && a.kind !== "rd").map((a) => ({ id: a.id, name: a.name, institution: a.institution, mask: a.mask, card: false, wallet: a.kind === "wallet" })),
    ...data.cards.map((c) => ({ id: c.id, name: c.name, institution: c.institution, mask: c.mask, card: true, wallet: false })),
  ];
  return options
    .map((o) => {
      const why: string[] = [];
      let score = 0;
      const text = `${o.name} ${o.institution}`;
      if (banks.some((b) => INSTITUTIONS.find(([, key]) => key === b)![0].test(text))) {
        score += 3;
        why.push("same bank");
      }
      if (digits && o.mask?.endsWith(digits)) {
        score += 4;
        why.push(`number ends ${digits}`);
      }
      if (saysCard === o.card) score += 1;
      else score -= 3;
      if (saysWallet && o.wallet) {
        score += 3;
        why.push("wallet");
      }
      if (o.name.toLowerCase() === label.trim().toLowerCase()) {
        score += 5;
        why.push("same name");
      }
      return { id: o.id, name: o.mask ? `${o.name} ••${o.mask}` : o.name, why, score };
    })
    .filter((c) => c.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

/* ───────────── Reading rows ───────────── */

/** One row of the file as the layout reads it. */
export interface ReadRow {
  row: number;
  cells: string[];
  date?: ISODate;
  /** Signed from the row's account's side: positive is money in. */
  amount?: number;
  description: string;
  payee: string;
  label: string;
  tag?: string;
  reference?: string;
  balance?: number;
  note?: string;
  /** Why the row can't be read. */
  error?: string;
  /** Not a transaction: a blank line, a total, an opening balance. */
  ignored?: boolean;
}

const NOT_A_TRANSACTION = /^(total|totals|grand total|opening balance|closing balance|balance (b\/f|c\/f|brought forward|carried forward)|statement summary|page \d+)/i;
const cell = (row: readonly string[], index: number | undefined) => (index === undefined ? "" : (row[index] ?? "").trim());

/** Every row below the header, read with `layout`. */
export function readRows(file: ImportFile, layout: ImportLayout, defaultLabel = "Statement"): ReadRow[] {
  const table = file.tables[layout.table];
  if (!table) return [];
  const out: ReadRow[] = [];
  for (let row = layout.headerRow + 1; row < table.rows.length && out.length < IMPORT_MAX_ROWS; row += 1) {
    const cells = table.rows[row];
    if (nonEmpty(cells) === 0) continue;
    const description = layout.description.map((i) => cell(cells, i)).filter(Boolean).join(" · ");
    const read: ReadRow = { row, cells, description, payee: payeeOf(layout.description.map((i) => cell(cells, i)).find(Boolean) ?? ""), label: cell(cells, layout.account) || defaultLabel };
    const tag = cell(cells, layout.category).replace(/^#\s*/, "");
    if (tag) read.tag = tag;
    const reference = cell(cells, layout.reference);
    if (reference) read.reference = reference;
    const note = (layout.note ?? []).map((i) => cell(cells, i)).filter(Boolean).join(" · ");
    if (note) read.note = note;
    const balance = parseAmount(cell(cells, layout.balance));
    if (balance !== undefined) read.balance = balance;

    read.date = parseStatementDate(cell(cells, layout.date), layout.dateOrder);
    let amount: number | undefined;
    if (layout.debit !== undefined || layout.credit !== undefined) {
      const out$ = parseAmount(cell(cells, layout.debit));
      const in$ = parseAmount(cell(cells, layout.credit));
      if (out$ !== undefined || in$ !== undefined) amount = roundMoney(Math.abs(in$ ?? 0) - Math.abs(out$ ?? 0));
    } else {
      amount = parseAmount(cell(cells, layout.amount));
      const drCr = cell(cells, layout.drCr);
      if (amount !== undefined && drCr) {
        if (/^d(r|ebit)?\.?$/i.test(drCr)) amount = -Math.abs(amount);
        else if (/^c(r|redit)?\.?$/i.test(drCr)) amount = Math.abs(amount);
      }
    }
    if (amount !== undefined && layout.invertSign) amount = -amount;
    if (amount !== undefined) read.amount = amount + 0;

    if (!read.date && read.amount === undefined) read.ignored = true;
    else if (NOT_A_TRANSACTION.test(description) || NOT_A_TRANSACTION.test(cells.find((c) => c.trim()) ?? "")) read.ignored = true;
    else if (!read.date) read.error = `The date “${cell(cells, layout.date)}” isn’t a date.`;
    else if (read.amount === undefined) read.error = "There’s no amount in this row.";
    else if (read.amount === 0) read.ignored = true;
    else if (Math.abs(read.amount) > MAX_TRANSACTION) read.error = "The amount is more than ₹10 crore.";
    out.push(read);
  }
  return out;
}

/* ───────────── Planning the records ───────────── */

export type ImportRowStatus = "new" | "duplicate" | "skipped" | "failed";

/**
 * Why a row isn't new, as a code (Article 6: codes, not copy), beside the
 * `reason` it is shown with. Open (Article 5): treat an unknown code as
 * "left out".
 * - `unreadable`, `after-today`: failed.
 * - `unsettled-account`, `no-category`, `one-sided-transfer`: skipped until
 *   the plan settles which account it is, its category, or its transfer's
 *   other account. These are what the importer still has to settle.
 * - `source-skipped`, `same-account`, `left-out`: skipped by choice.
 * - `duplicate`: already in the ledger.
 */
export type ImportRowCause =
  | "unreadable"
  | "after-today"
  | "unsettled-account"
  | "no-category"
  | "one-sided-transfer"
  | "source-skipped"
  | "same-account"
  | "left-out"
  | "duplicate";

/** Where a row's category came from. */
export type CategorySource = "row" | "transfer" | "tag" | "payee" | "habit" | "fallback";

/** One row of the file, and what it becomes. */
export interface ImportRow {
  row: number;
  status: ImportRowStatus;
  /** Why it is a duplicate, skipped or failed. */
  reason?: string;
  /** The same, as a code. */
  cause?: ImportRowCause;
  label: string;
  payee: string;
  tag?: string;
  cells: string[];
  /** What it is saved as. Duplicates and skipped rows that could be read have one too, so the user can bring them back. */
  transaction?: Transaction;
  categoryFrom?: CategorySource;
  /** The transaction already in the ledger that this row repeats. */
  duplicateOf?: string;
}

export interface ImportPreview {
  /** What the import adds: only rows whose status is `new`, and the accounts and categories they use. */
  records: ImportRecords;
  rows: ImportRow[];
  /** What must be settled before the import can be saved. */
  problems: string[];
  /** What the user should know, but needn't change. */
  warnings: string[];
  /** Ids in `records` that stand in for ids the client must make before committing (`ImportCommit.ids`). */
  newIds: string[];
}

export interface PlanImportOptions {
  /** The user's today (Article 6). Rows after it can't be saved. */
  today: ISODate;
  /** The import's id, stored on each transaction. */
  importId?: string;
  /** Real ids for the stand-ins in a preview, keyed by stand-in. */
  ids?: Record<string, string>;
}

const NEW = "new:";
const ACCOUNT_STANDIN = "new-account:";
const ROW_STANDIN = "row:";
const AUTO_TRANSFERS: NewImportCategory = { key: "transfers", name: "Transfers", group: "transfers" };
const SPENDING: readonly CategoryGroup[] = ["essentials", "lifestyle", "commitments"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Any id that passes as a record id: new records are checked before the client gives them theirs. */
const UUID_STAND_IN = "00000000-0000-7000-8000-000000000000";

/** The stand-in id of a row's transaction, an account the import creates, or a category it creates. */
export const rowStandIn = (row: number) => `${ROW_STANDIN}${row}`;
export const accountStandIn = (label: string) => `${ACCOUNT_STANDIN}${label}`;
export const categoryRef = (key: string) => `${NEW}${key}`;

function methodFor(text: string, account: { card: boolean; cash: boolean; wallet: boolean }, fallback: PaymentMethod): PaymentMethod {
  if (account.cash) return "Cash";
  if (/\bATM\b|cash wdl|cash withdrawal|\bNWD\b|\bAWB\b/i.test(text)) return "ATM";
  if (/\bNACH\b|\bACH\b|\bECS\b/i.test(text)) return "NACH";
  if (/mandate|autopay|auto[ -]?debit|automatic payment|standing instruction|\bSI\b/i.test(text)) return "Auto-debit";
  if (/\bNEFT\b|\bRTGS\b/i.test(text)) return "NEFT";
  if (/\bIMPS\b|\bMMT\b/i.test(text)) return "IMPS";
  if (account.card) return "Card";
  if (/\bUPI\b|@|paytm|gpay|google pay|phonepe|bhim/i.test(text)) return "UPI";
  if (/net ?banking|\bIB\b|billpay|\bBIL\//i.test(text)) return "Netbanking";
  if (/\bPOS\b|card/i.test(text)) return "Card";
  if (account.wallet) return "UPI";
  return fallback;
}

function typeFor(amount: number, text: string, group: CategoryGroup | undefined, name: string): TxnType {
  if (amount > 0) {
    if (/refund|reversal|reversed|cashback|cash back|chargeback/i.test(text)) return "refund";
    if (/dividend/i.test(text)) return "dividend";
    if (/\binterest\b|\bint\.? ?(cr|pd|paid)\b/i.test(text)) return "interest";
    return group && SPENDING.includes(group) ? "refund" : "income";
  }
  if (group === "commitments") {
    if (/emi|loan/i.test(name)) return "emi";
    if (/invest|sip|mutual|fund|stock|share|gold|nps|ppf|deposit/i.test(name)) return "investment";
  }
  return "expense";
}

const lower = (s: string) => s.trim().toLowerCase();

/** A label's earliest date. */
function firstDateOf(readable: readonly ReadRow[], label: string): ISODate | undefined {
  return readable
    .filter((r) => r.label === label)
    .map((r) => r.date!)
    .sort()[0];
}

/** The balance before a label's earliest row, from the balance column, when the file has one. */
function openingFromBalancesOf(readable: readonly ReadRow[], label: string): number | undefined {
  const rows = readable.filter((r) => r.label === label && r.balance !== undefined);
  if (!rows.length) return undefined;
  const newestFirst = rows.length > 1 && rows[0].date! > rows[rows.length - 1].date!;
  const earliest = newestFirst ? rows[rows.length - 1] : rows[0];
  return roundMoney(earliest.balance! - earliest.amount!);
}

/**
 * Where an account the user adds for a source should start, so every row the
 * import brings moves its balance: on the source's first date, with the
 * balance before that row when the file has a balance column. A label with
 * no rows (one the agent got wrong) starts on the file's first date.
 */
export function sourceOpening(file: ImportFile, plan: ImportPlan, label: string, today: ISODate): { on: ISODate; balance?: number } {
  if (!file.tables[plan.layout.table]) return { on: today };
  const readable = readRows(file, plan.layout, plan.defaultAccount?.trim() || "Statement").filter((r) => !r.ignored && !r.error);
  const on = firstDateOf(readable, label);
  if (!on) return { on: readable.map((r) => r.date!).sort()[0] ?? today };
  const balance = openingFromBalancesOf(readable, label);
  return balance === undefined ? { on } : { on, balance };
}

/**
 * The records a file becomes under `plan`, row by row: which rows are new,
 * which repeat a transaction already in the ledger (left out unless the user
 * brings them back), which are left out or can't be read, and why. The
 * client shows it for review; the server runs it again to commit.
 */
export function planImport(data: WorkspaceData, file: ImportFile, plan: ImportPlan, options: PlanImportOptions): ImportPreview {
  const { today, importId } = options;
  const ids = options.ids ?? {};
  const idOf = (standIn: string) => ids[standIn] ?? standIn;
  const problems: string[] = [];
  const warnings: string[] = [];
  const layout = plan.layout;
  if (!file.tables[layout.table]) {
    return { records: EMPTY_IMPORT_RECORDS, rows: [], problems: ["The layout points at a table the file doesn’t have."], warnings, newIds: [] };
  }
  const read = readRows(file, layout, plan.defaultAccount?.trim() || "Statement");
  const readable = read.filter((r) => !r.ignored && !r.error);

  /* Accounts */
  type Resolved = { id: string; card: boolean; cash: boolean; wallet: boolean; name: string; openingOn?: ISODate } | "skip" | undefined;
  const accountsById = new Map(data.cashAccounts.map((a) => [a.id, a]));
  const cardsById = new Map(data.cards.map((c) => [c.id, c]));
  const newAccounts = new Map<string, CashAccountRecord>();
  const newCards = new Map<string, CreditCardRecord>();
  const resolvedLabels = new Map<string, Resolved>();
  /** Labels set to a new card that still lacks details: `problems` already says what. */
  const incomplete = new Set<string>();
  const firstDate = (label: string) => firstDateOf(readable, label) ?? today;
  const openingFromBalances = (label: string) => openingFromBalancesOf(readable, label);

  /**
   * A new account or card passes the same checks its command will (a name
   * that fits, days of the month that exist), so a bad value is a problem
   * the agent and the review show, not a refused commit.
   */
  function acceptNew(collection: "accounts" | "cards", record: CashAccountRecord | CreditCardRecord, what: string): boolean {
    const checked = validateRecord(collection, { ...record, id: UUID_STAND_IN }, { today: options.today, creating: true });
    if (!checked.ok) problems.push(`To add ${what}: ${firstError(checked.errors)}`);
    return checked.ok;
  }

  function resolveLabel(label: string): Resolved {
    if (resolvedLabels.has(label)) return resolvedLabels.get(label);
    let resolved: Resolved;
    const target = plan.accounts[label];
    if (!target) resolved = undefined;
    else if (target.action === "skip") resolved = "skip";
    else if (target.action === "existing") {
      const a = accountsById.get(target.id);
      const c = cardsById.get(target.id);
      if (a && (a.kind === "fd" || a.kind === "rd")) {
        problems.push(`“${label}” is set to ${a.name}, a deposit. Choose a bank account, wallet, cash or a card.`);
      } else if (a || c) {
        resolved = { id: target.id, card: Boolean(c), cash: a?.kind === "cash", wallet: a?.kind === "wallet", name: a?.name ?? c!.name, openingOn: data.openingBalances[target.id]?.on };
      } else problems.push(`“${label}” is set to an account that doesn’t exist any more. Choose it again.`);
    } else {
      const standIn = accountStandIn(label);
      const id = idOf(standIn);
      const on = firstDate(label);
      const opening = target.openingBalance ?? openingFromBalances(label) ?? 0;
      if (target.type === "card") {
        const missing = [
          !target.mask || !/^\d{4}$/.test(target.mask) ? "its last 4 digits" : "",
          !target.network ? "its network" : "",
          !(target.limit && target.limit > 0) ? "its credit limit" : "",
          !target.statementDay ? "its statement day" : "",
          !target.dueDay ? "its due day" : "",
        ].filter(Boolean);
        let ok = !missing.length;
        if (!ok) problems.push(`To add the card “${target.name || label}”, give ${missing.join(", ")}.`);
        else {
          const card: CreditCardRecord = {
            id,
            name: target.name.trim() || label,
            institution: target.institution.trim() || label,
            network: target.network!,
            mask: target.mask!,
            currency: "INR",
            limit: target.limit!,
            statementDay: target.statementDay!,
            dueDay: target.dueDay!,
            rewardPoints: 0,
            openingBalance: opening,
            openingBalanceOn: on,
          };
          ok = acceptNew("cards", card, `the card “${card.name}”`);
          if (ok) newCards.set(standIn, card);
        }
        if (!ok) incomplete.add(label);
        resolved = ok ? { id, card: true, cash: false, wallet: false, name: target.name, openingOn: on } : undefined;
      } else {
        const account: CashAccountRecord = {
          id,
          kind: target.type,
          name: target.name.trim() || label,
          institution: target.institution.trim() || (target.type === "cash" ? "Home" : label),
          ...(target.mask && target.type !== "cash" && /^\d{4}$/.test(target.mask) && { mask: target.mask }),
          currency: "INR",
          openingBalance: opening,
          openingBalanceOn: on,
          role: `Added from ${file.fileName}`.slice(0, 160),
          openedOn: on,
          liquid: true,
        };
        if (acceptNew("accounts", account, `the account “${account.name}”`)) {
          newAccounts.set(standIn, account);
          resolved = { id, card: false, cash: target.type === "cash", wallet: target.type === "wallet", name: target.name, openingOn: on };
        } else incomplete.add(label);
      }
    }
    resolvedLabels.set(label, resolved);
    return resolved;
  }

  /** A transfer rule's other side: a source label, or one of the user's own accounts by id. */
  function resolveCounterpart(ref: string): Resolved {
    if (plan.accounts[ref]) return resolveLabel(ref);
    const a = accountsById.get(ref);
    const c = cardsById.get(ref);
    if (a || c) return { id: ref, card: Boolean(c), cash: a?.kind === "cash", wallet: a?.kind === "wallet", name: a?.name ?? c!.name, openingOn: data.openingBalances[ref]?.on };
    return undefined;
  }

  /* Categories */
  const categoriesById = new Map(data.categories.map((c) => [c.id, c]));
  const newCategories = new Map<string, NewImportCategory>();
  for (const c of plan.newCategories ?? []) if (c.key && c.name.trim()) newCategories.set(c.key, c);
  const usedNewCategories = new Set<string>();
  const badRefs = new Set<string>();

  function category(ref: string | undefined): { id: string; group: CategoryGroup; name: string } | undefined {
    if (!ref) return undefined;
    if (ref.startsWith(NEW)) {
      const c = newCategories.get(ref.slice(NEW.length));
      if (!c) {
        badRefs.add(ref);
        return undefined;
      }
      return { id: idOf(ref), group: c.group, name: c.name };
    }
    const c = categoriesById.get(ref);
    if (!c) {
      badRefs.add(ref);
      return undefined;
    }
    return c;
  }
  const useCategory = (c: { id: string } | undefined) => {
    if (!c) return;
    for (const [key] of newCategories) if (idOf(categoryRef(key)) === c.id) usedNewCategories.add(key);
  };

  let transfersCategory = data.categories.find((c) => c.group === "transfers");
  const transferCategory = () => {
    if (transfersCategory) return transfersCategory;
    const planned = [...newCategories.values()].find((c) => c.group === "transfers");
    if (planned) return { id: idOf(categoryRef(planned.key)), group: planned.group, name: planned.name };
    newCategories.set(AUTO_TRANSFERS.key, AUTO_TRANSFERS);
    transfersCategory = { id: idOf(categoryRef(AUTO_TRANSFERS.key)), ...AUTO_TRANSFERS };
    return transfersCategory;
  };

  const tagMap = new Map(Object.entries(plan.tags ?? {}).map(([tag, ref]) => [lower(tag.replace(/^#\s*/, "")), ref]));
  const payeeMap = new Map(Object.entries(plan.payees ?? {}));
  // How the user filed the same payee before.
  const habits = new Map<string, Map<string, number>>();
  for (const t of data.transactions.slice(0, 3000)) {
    if (t.type === "transfer" || t.type === "card_payment" || !categoriesById.has(t.categoryId)) continue;
    const key = payeeKey(payeeOf(t.description));
    if (!key) continue;
    const counts = habits.get(key) ?? new Map<string, number>();
    counts.set(t.categoryId, (counts.get(t.categoryId) ?? 0) + 1);
    habits.set(key, counts);
  }
  const habitOf = (payee: string, income: boolean) => {
    const counts = habits.get(payeeKey(payee));
    if (!counts) return undefined;
    const best = [...counts.entries()].filter(([id]) => (categoriesById.get(id)?.group === "income") === income).sort((a, b) => b[1] - a[1])[0];
    return best ? categoriesById.get(best[0]) : undefined;
  };

  /* Duplicates: what the ledger already holds, from each account's side */
  const existing = new Map<string, { id: string; date: ISODate; payee: string }[]>();
  for (const t of data.transactions) {
    if (importId && t.importId === importId) continue;
    const add = (accountId: string, amount: number) => {
      const key = `${accountId}|${toMinorUnits(amount)}`;
      const list = existing.get(key) ?? [];
      list.push({ id: t.id, date: t.date, payee: payeeKey(payeeOf(t.description)) });
      existing.set(key, list);
    };
    add(t.accountId, t.amount);
    if (t.counterpartyId) add(t.counterpartyId, -t.amount);
  }
  const claimed = new Set<string>();
  function duplicateOf(accountId: string, amount: number, date: ISODate, payee: string): string | undefined {
    const list = existing.get(`${accountId}|${toMinorUnits(amount)}`);
    if (!list) return undefined;
    const key = payeeKey(payee);
    const match =
      list.find((x) => !claimed.has(x.id) && x.date === date) ??
      list.find((x) => !claimed.has(x.id) && Math.abs(diffDays(x.date, date)) <= 3 && key && (x.payee === key || x.payee.startsWith(key) || key.startsWith(x.payee)));
    if (match) claimed.add(match.id);
    return match?.id;
  }

  /* Rows */
  const unmapped = new Map<string, number>();
  const uncategorised = { count: 0 };
  /** Rows a transfers category catches without a transfer rule, by what filed them. */
  const oneSided = new Map<string, number>();
  const beforeOpening = new Map<string, { name: string; on: ISODate; count: number }>();
  const rows: ImportRow[] = [];
  const transactions: Transaction[] = [];
  const fallbackMethod = plan.method ?? "UPI";

  for (const r of read) {
    if (r.ignored) continue;
    const base = { row: r.row, label: r.label, payee: r.payee, cells: r.cells, ...(r.tag && { tag: r.tag }) };
    if (r.error) {
      rows.push({ ...base, status: "failed", cause: "unreadable", reason: r.error });
      continue;
    }
    const override = plan.rows?.[String(r.row)];
    const account = resolveLabel(r.label);
    if (account === "skip") {
      rows.push({ ...base, status: "skipped", cause: "source-skipped", reason: `You chose not to import “${r.label}”.` });
      continue;
    }
    if (!account) {
      if (!incomplete.has(r.label)) unmapped.set(r.label, (unmapped.get(r.label) ?? 0) + 1);
      rows.push({ ...base, status: "skipped", cause: "unsettled-account", reason: `Which account “${r.label}” is hasn’t been settled.` });
      continue;
    }
    if (r.date! > today) {
      rows.push({ ...base, status: "failed", cause: "after-today", reason: "It’s dated after today." });
      continue;
    }

    const text = `${r.description} ${r.tag ?? ""} ${r.reference ?? ""}`;
    const rule = (plan.transfers ?? []).find(
      (t) => (t.tag && r.tag && lower(t.tag.replace(/^#\s*/, "")) === lower(r.tag)) || (t.contains && lower(r.description).includes(lower(t.contains))),
    );
    let txn: Transaction;
    let categoryFrom: CategorySource;
    const note = [r.note, r.reference && `Ref ${r.reference}`].filter(Boolean).join(" · ").slice(0, 1000) || undefined;
    const description = (r.payee || r.description || "Statement entry").slice(0, 200);
    const counterpart = rule ? resolveCounterpart(rule.counterpart) : undefined;

    if (rule && counterpart && counterpart !== "skip") {
      if (counterpart.id === account.id) {
        rows.push({ ...base, status: "skipped", cause: "same-account", reason: "It moves money within the same account." });
        continue;
      }
      const signed = rule.direction === "out" ? -Math.abs(r.amount!) : rule.direction === "in" ? Math.abs(r.amount!) : r.amount!;
      // A transfer is stored from the side the money left (Article 6).
      const [from, to] = signed < 0 ? [account, counterpart] : [counterpart, account];
      const cat = transferCategory();
      useCategory(cat);
      categoryFrom = "transfer";
      txn = {
        id: idOf(rowStandIn(r.row)),
        date: r.date!,
        description,
        amount: -Math.abs(signed),
        type: to.card && !from.card ? "card_payment" : "transfer",
        categoryId: cat.id,
        accountId: from.id,
        counterpartyId: to.id,
        method: methodFor(text, from, fallbackMethod === "Cash" ? "UPI" : fallbackMethod),
        ...(note && { note }),
        source: "imported",
        status: "cleared",
        ...(importId && { importId }),
      };
    } else {
      if (rule && !counterpart) problems.push(`A transfer rule points at “${rule.counterpart}”, which isn’t a source in the file or one of your accounts.`);
      const income = r.amount! > 0;
      let chosen: { id: string; group: CategoryGroup; name: string } | undefined;
      if (override?.categoryId && (chosen = category(override.categoryId))) categoryFrom = "row";
      else if (r.tag && tagMap.has(lower(r.tag)) && (chosen = category(tagMap.get(lower(r.tag))))) categoryFrom = "tag";
      else if (payeeMap.has(payeeKey(r.payee)) && (chosen = category(payeeMap.get(payeeKey(r.payee))))) categoryFrom = "payee";
      else if ((chosen = habitOf(r.payee, income))) categoryFrom = "habit";
      else {
        chosen = category(income ? (plan.fallback?.income ?? plan.fallback?.expense) : plan.fallback?.expense);
        categoryFrom = "fallback";
      }
      if (!chosen) {
        uncategorised.count += 1;
        rows.push({ ...base, status: "skipped", cause: "no-category", reason: "It has no category yet." });
        continue;
      }
      // A transfer needs its other account, which only a transfer rule gives.
      if (chosen.group === "transfers") {
        const what = categoryFrom === "tag" ? `tag “${r.tag}”` : categoryFrom === "payee" ? `payee “${r.payee}”` : "the fallback";
        oneSided.set(what, (oneSided.get(what) ?? 0) + 1);
        rows.push({ ...base, status: "skipped", cause: "one-sided-transfer", reason: "It’s filed as a transfer, but the other account isn’t known." });
        continue;
      }
      useCategory(chosen);
      const type = typeFor(r.amount!, text, chosen.group, chosen.name);
      txn = {
        id: idOf(rowStandIn(r.row)),
        date: r.date!,
        description,
        amount: r.amount!,
        type,
        categoryId: chosen.id,
        accountId: account.id,
        method: methodFor(text, account, fallbackMethod),
        ...(note && { note }),
        source: "imported",
        status: "cleared",
        ...(importId && { importId }),
      };
    }

    const dupe = duplicateOf(txn.accountId, txn.amount, txn.date, r.payee);
    if (override?.skip) {
      rows.push({ ...base, status: "skipped", cause: "left-out", reason: "You left it out.", transaction: txn, categoryFrom, ...(dupe && { duplicateOf: dupe }) });
      continue;
    }
    if (dupe && override?.skip !== false) {
      rows.push({ ...base, status: "duplicate", cause: "duplicate", reason: "It’s already in your ledger.", transaction: txn, categoryFrom, duplicateOf: dupe });
      continue;
    }
    for (const side of [account, counterpart]) {
      if (side && side !== "skip" && side.openingOn && txn.date < side.openingOn && (accountsById.has(side.id) || cardsById.has(side.id))) {
        const entry = beforeOpening.get(side.id) ?? { name: side.name, on: side.openingOn, count: 0 };
        entry.count += 1;
        beforeOpening.set(side.id, entry);
      }
    }
    rows.push({ ...base, status: "new", transaction: txn, categoryFrom });
    transactions.push(txn);
  }

  /* What must be settled, and what to know */
  for (const [label, count] of unmapped) problems.push(`Say which account “${label}” is (${count} row${count === 1 ? "" : "s"}).`);
  for (const [what, count] of oneSided) {
    problems.push(
      `${count} row${count === 1 ? " is" : "s are"} filed under a transfers category by ${what}, without the other account. A transfer is a move between the user’s own accounts: add a transfer rule naming the other account, or file them under a spending category (money sent to people is spending).`,
    );
  }
  if (uncategorised.count) problems.push(`${uncategorised.count} row${uncategorised.count === 1 ? " has" : "s have"} no category. Map their tags or payees, or choose a category for the rest.`);
  for (const ref of badRefs) problems.push(`The plan uses a category that doesn’t exist: ${ref}.`);
  for (const [id, b] of beforeOpening) {
    if (newAccounts.has(id) || newCards.has(id)) continue;
    warnings.push(`${b.count} row${b.count === 1 ? " is" : "s are"} dated before ${b.name}’s opening balance (${b.on}), so ${b.count === 1 ? "it shows" : "they show"} in its history but won’t change its balance.`);
  }
  const duplicates = rows.filter((r) => r.status === "duplicate").length;
  if (duplicates) warnings.push(`${duplicates} row${duplicates === 1 ? " is" : "s are"} already in your ledger and will be left out.`);
  if (file.readByModel) warnings.push("This file was read from a PDF or picture by AI. Check the amounts and dates against the statement before importing.");

  // A new account opens on the first day anything touches it, so a top-up before its first payment still counts.
  const firstTouch = new Map<string, ISODate>();
  for (const t of transactions) {
    for (const id of [t.accountId, t.counterpartyId]) if (id && (!firstTouch.has(id) || t.date < firstTouch.get(id)!)) firstTouch.set(id, t.date);
  }
  for (const record of [...newAccounts.values(), ...newCards.values()]) {
    const on = firstTouch.get(record.id);
    if (!on || on >= record.openingBalanceOn) continue;
    record.openingBalanceOn = on;
    if ("openedOn" in record) record.openedOn = on;
  }

  const usedIds = new Set(transactions.flatMap((t) => [t.accountId, t.counterpartyId, t.categoryId]));
  const categories: Category[] = [...newCategories.values()]
    .filter((c) => usedNewCategories.has(c.key) || usedIds.has(idOf(categoryRef(c.key))))
    .map((c) => ({ id: idOf(categoryRef(c.key)), name: c.name.trim().slice(0, 60), group: c.group }));
  const records: ImportRecords = {
    accounts: [...newAccounts.values()].filter((a) => usedIds.has(a.id)),
    cards: [...newCards.values()].filter((c) => usedIds.has(c.id)),
    categories,
    transactions,
  };
  const newIds = [...records.accounts, ...records.cards, ...records.categories, ...records.transactions].map((x) => x.id).filter((id) => !UUID.test(id));
  return { records, rows, problems: [...new Set(problems)], warnings, newIds };
}

/** A commit's ids map: a fresh id for every stand-in, from `newId` (the client's UUIDv7 source). */
export function commitIds(preview: ImportPreview, newId: () => string): Record<string, string> {
  return Object.fromEntries(preview.newIds.map((standIn) => [standIn, newId()]));
}

/* ───────────── What the agent reads back ───────────── */

const sum = (values: number[]) => roundMoney(values.reduce((s, v) => s + v, 0));

export interface ImportSummaryForAgent {
  rows: { read: number; new: number; duplicate: number; skipped: number; failed: number };
  dates?: { from: ISODate; to: ISODate };
  sources: { label: string; rows: number; moneyIn: number; moneyOut: number; becomes: string }[];
  tags?: { tag: string; rows: number; category: string }[];
  categories: { name: string; rows: number; total: number; from: string }[];
  /** Payees left to the fallback category, the ones worth filing. */
  fallbackPayees: { payee: string; key: string; rows: number; total: number }[];
  failures: { row: number; reason: string; cells: string[] }[];
  problems: string[];
  warnings: string[];
  sample: { row: number; date: ISODate; description: string; amount: number; type: TxnType; account: string; toAccount?: string; category: string }[];
}

/**
 * How a plan reads the whole file, in a few hundred tokens: the import agent
 * checks every change against it (`updatePlan`), and so never needs to see
 * every row.
 */
export function summarizeImport(data: WorkspaceData, file: ImportFile, plan: ImportPlan, preview: ImportPreview): ImportSummaryForAgent {
  const categoryNames = new Map([...data.categories, ...preview.records.categories].map((c) => [c.id, c.name]));
  for (const c of plan.newCategories ?? []) categoryNames.set(categoryRef(c.key), c.name);
  const accountNames = new Map<string, string>([
    ...data.cashAccounts.map((a): [string, string] => [a.id, a.mask ? `${a.name} ••${a.mask}` : a.name]),
    ...data.cards.map((c): [string, string] => [c.id, `${c.name} ••${c.mask}`]),
    ...preview.records.accounts.map((a): [string, string] => [a.id, `${a.name} (new)`]),
    ...preview.records.cards.map((c): [string, string] => [c.id, `${c.name} (new card)`]),
  ]);
  const name = (id: string) => accountNames.get(id) ?? categoryNames.get(id) ?? id;
  const counted = preview.rows.filter((r) => r.status !== "failed");
  const bySource = new Map<string, ImportRow[]>();
  for (const r of preview.rows) bySource.set(r.label, [...(bySource.get(r.label) ?? []), r]);
  const readRowsAll = readRows(file, plan.layout, plan.defaultAccount?.trim() || "Statement");
  const amountOf = new Map(readRowsAll.map((r) => [r.row, r.amount ?? 0]));

  const describeTarget = (label: string) => {
    const t = plan.accounts[label];
    if (!t) return "NOT SETTLED: ask the user";
    if (t.action === "skip") return "left out";
    if (t.action === "existing") return `${name(t.id)} (existing)`;
    return `new ${t.type === "card" ? "card" : `${t.type} account`} “${t.name}”`;
  };

  const tagRows = new Map<string, number>();
  for (const r of counted) if (r.tag) tagRows.set(r.tag, (tagRows.get(r.tag) ?? 0) + 1);
  const tagMap = new Map(Object.entries(plan.tags ?? {}).map(([t, ref]) => [lower(t.replace(/^#\s*/, "")), ref]));

  const byCategory = new Map<string, { rows: number; total: number; from: Set<string> }>();
  const fallback = new Map<string, { payee: string; rows: number; total: number }>();
  for (const r of preview.rows) {
    if (r.status !== "new" || !r.transaction) continue;
    const t = r.transaction;
    const line = byCategory.get(t.categoryId) ?? { rows: 0, total: 0, from: new Set<string>() };
    line.rows += 1;
    line.total += t.amount;
    line.from.add(r.categoryFrom ?? "fallback");
    byCategory.set(t.categoryId, line);
    if (r.categoryFrom === "fallback") {
      const key = payeeKey(r.payee) || lower(r.payee);
      const f = fallback.get(key) ?? { payee: r.payee, rows: 0, total: 0 };
      f.rows += 1;
      f.total += t.amount;
      fallback.set(key, f);
    }
  }
  const dates = counted.map((r) => r.transaction?.date).filter((d): d is ISODate => Boolean(d)).sort();
  const newRows = preview.rows.filter((r) => r.status === "new");
  const pick = newRows.length <= 8 ? newRows : [...newRows.slice(0, 4), ...newRows.filter((r) => r.transaction?.type !== "expense").slice(0, 2), ...newRows.slice(-2)];

  return {
    rows: {
      read: preview.rows.length,
      new: newRows.length,
      duplicate: preview.rows.filter((r) => r.status === "duplicate").length,
      skipped: preview.rows.filter((r) => r.status === "skipped").length,
      failed: preview.rows.filter((r) => r.status === "failed").length,
    },
    ...(dates.length && { dates: { from: dates[0], to: dates[dates.length - 1] } }),
    sources: [...bySource.entries()].map(([label, rs]) => {
      const amounts = rs.map((r) => amountOf.get(r.row) ?? 0);
      return { label, rows: rs.length, moneyIn: sum(amounts.filter((a) => a > 0)), moneyOut: sum(amounts.filter((a) => a < 0)), becomes: describeTarget(label) };
    }),
    ...(tagRows.size && {
      tags: [...tagRows.entries()].sort((a, b) => b[1] - a[1]).map(([tag, rows]) => {
        const ref = tagMap.get(lower(tag));
        return { tag, rows, category: ref ? name(ref) : "NOT MAPPED: choose one of the user's categories, or a new one" };
      }),
    }),
    categories: [...byCategory.entries()]
      .sort((a, b) => b[1].rows - a[1].rows)
      .slice(0, 15)
      .map(([id, line]) => ({ name: name(id), rows: line.rows, total: roundMoney(line.total), from: [...line.from].join(", ") })),
    fallbackPayees: [...fallback.entries()]
      .sort((a, b) => b[1].rows - a[1].rows)
      .slice(0, 15)
      .map(([key, f]) => ({ payee: redact(f.payee), key, rows: f.rows, total: roundMoney(f.total) })),
    failures: preview.rows.filter((r) => r.status === "failed").slice(0, 5).map((r) => ({ row: r.row, reason: r.reason ?? "", cells: r.cells.map((c) => redact(c).slice(0, 60)) })),
    problems: preview.problems,
    warnings: preview.warnings,
    sample: pick.map((r) => ({
      row: r.row,
      date: r.transaction!.date,
      description: redact(r.transaction!.description),
      amount: r.transaction!.amount,
      type: r.transaction!.type,
      account: name(r.transaction!.accountId),
      ...(r.transaction!.counterpartyId && { toAccount: name(r.transaction!.counterpartyId) }),
      category: name(r.transaction!.categoryId),
    })),
  };
}

/** A payee `categorisePayees` sorts: its key, its name and example rows (both redacted), how many rows it has, and which way the money went. */
export interface PayeeToFile {
  key: string;
  payee: string;
  examples: string[];
  rows: number;
  moneyIn: boolean;
}

/** Payees that only the fallback category files, with how often they occur: what `categorisePayees` sorts. */
export function payeesToFile(preview: ImportPreview, limit = 400): PayeeToFile[] {
  const byKey = new Map<string, { key: string; payee: string; examples: Set<string>; rows: number; moneyIn: boolean }>();
  for (const r of preview.rows) {
    if (r.categoryFrom !== "fallback" || !r.transaction || r.status === "failed") continue;
    const key = payeeKey(r.payee);
    if (!key) continue;
    const entry = byKey.get(key) ?? { key, payee: r.payee, examples: new Set<string>(), rows: 0, moneyIn: r.transaction.amount > 0 };
    entry.rows += 1;
    if (entry.examples.size < 2) entry.examples.add(r.cells.filter(Boolean).join(" | ").slice(0, 160));
    byKey.set(key, entry);
  }
  return [...byKey.values()]
    .sort((a, b) => b.rows - a.rows)
    .slice(0, limit)
    .map((e) => ({ key: e.key, payee: redact(e.payee), examples: [...e.examples].map(redact), rows: e.rows, moneyIn: e.moneyIn }));
}

/* ───────────── Changing a plan ───────────── */

/** A change to a plan, as the agent's `updatePlan` sends it. `null` removes an entry. */
export interface ImportPlanPatch {
  layout?: Partial<ImportLayout>;
  defaultAccount?: string | null;
  accounts?: Record<string, AccountTarget | null>;
  newCategories?: NewImportCategory[];
  removeCategories?: string[];
  tags?: Record<string, string | null>;
  payees?: Record<string, string | null>;
  transfers?: TransferRule[];
  fallback?: { expense?: string | null; income?: string | null };
  method?: PaymentMethod | null;
  rows?: Record<string, RowOverride | null>;
}

function mergeMap<T>(current: Record<string, T> | undefined, patch: Record<string, T | null> | undefined): Record<string, T> | undefined {
  if (!patch) return current;
  const next: Record<string, T> = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}

/** `plan` with `patch` applied. Pure; the input is never changed. */
export function mergeImportPlan(plan: ImportPlan, patch: ImportPlanPatch): ImportPlan {
  const next: ImportPlan = { ...plan, layout: { ...plan.layout } };
  if (patch.layout) {
    for (const [key, value] of Object.entries(patch.layout)) {
      if (value === null) delete (next.layout as unknown as Record<string, unknown>)[key];
      else if (value !== undefined) (next.layout as unknown as Record<string, unknown>)[key] = value;
    }
  }
  if (patch.defaultAccount === null) delete next.defaultAccount;
  else if (patch.defaultAccount !== undefined) next.defaultAccount = patch.defaultAccount;
  next.accounts = mergeMap(plan.accounts, patch.accounts) ?? {};
  if (patch.newCategories || patch.removeCategories) {
    const byKey = new Map((plan.newCategories ?? []).map((c) => [c.key, c]));
    for (const c of patch.newCategories ?? []) byKey.set(c.key, c);
    for (const key of patch.removeCategories ?? []) byKey.delete(key);
    next.newCategories = [...byKey.values()];
  }
  next.tags = mergeMap(plan.tags, patch.tags);
  next.payees = mergeMap(plan.payees, patch.payees);
  if (patch.transfers) next.transfers = patch.transfers;
  if (patch.fallback) {
    const fallback = { ...plan.fallback };
    for (const side of ["expense", "income"] as const) {
      const v = patch.fallback[side];
      if (v === null) delete fallback[side];
      else if (v !== undefined) fallback[side] = v;
    }
    next.fallback = fallback;
  }
  if (patch.method === null) delete next.method;
  else if (patch.method !== undefined) next.method = patch.method;
  next.rows = mergeMap(plan.rows, patch.rows);
  return next;
}

/* ───────────── Checking a plan from outside ───────────── */

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isColumn = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 500;
const ACCOUNT_TYPES: readonly ImportAccountType[] = ["savings", "current", "cash", "wallet", "card"];
const GROUPS: readonly CategoryGroup[] = ["income", "essentials", "lifestyle", "commitments", "transfers"];
const NETWORKS: readonly CreditCard["network"][] = ["Visa", "Mastercard", "RuPay", "Amex"];
const METHODS: readonly PaymentMethod[] = ["UPI", "Card", "NEFT", "IMPS", "NACH", "Auto-debit", "Cash", "Netbanking", "ATM"];
const MAX_ENTRIES = 25_000;

/**
 * An `ImportPlan` from untrusted JSON (a client's commit), or a message per
 * field that is wrong. It checks the shape; `planImport` reports anything
 * that doesn't fit the file or the user's records.
 */
export function readImportPlan(input: unknown): Validation<ImportPlan> {
  const errors: FieldErrors = {};
  const fail = (key: string, message: string) => {
    errors[key] ??= message;
  };
  if (!isObject(input)) return { ok: false, errors: { plan: "Send the plan as a JSON object." } };
  const layout = input.layout;
  if (!isObject(layout)) fail("layout", "The plan needs a layout.");
  else {
    for (const key of ["table", "headerRow", "date"]) if (!Number.isInteger(layout[key]) || (layout[key] as number) < 0) fail(`layout.${key}`, `The layout's ${key} must be a row or column number.`);
    for (const key of ["amount", "debit", "credit", "drCr", "account", "category", "reference", "balance"]) {
      if (layout[key] !== undefined && !isColumn(layout[key])) fail(`layout.${key}`, `The layout's ${key} must be a column number.`);
    }
    for (const key of ["description", "note"]) {
      const v = layout[key];
      if (v !== undefined && (!Array.isArray(v) || v.length > 10 || !v.every(isColumn))) fail(`layout.${key}`, `The layout's ${key} must be a list of column numbers.`);
    }
    if (!Array.isArray(layout.description)) fail("layout.description", "The layout's description must be a list of column numbers.");
    if (!["DMY", "MDY", "YMD"].includes(layout.dateOrder as string)) fail("layout.dateOrder", "The date order must be DMY, MDY or YMD.");
    if (layout.amount === undefined && layout.debit === undefined && layout.credit === undefined) fail("layout.amount", "The layout needs an amount column, or debit and credit columns.");
  }
  if (!isObject(input.accounts)) fail("accounts", "The plan needs its accounts.");
  else {
    for (const [label, t] of Object.entries(input.accounts)) {
      if (!isObject(t) || !["existing", "create", "skip"].includes(t.action as string)) fail(`accounts.${label}`, `Say what “${label}” becomes.`);
      else if (t.action === "existing" && (typeof t.id !== "string" || !UUID.test(t.id))) fail(`accounts.${label}`, `Choose the account “${label}” is.`);
      else if (t.action === "create") {
        if (!ACCOUNT_TYPES.includes(t.type as ImportAccountType)) fail(`accounts.${label}`, `Choose the type of “${label}”.`);
        if (typeof t.name !== "string" || typeof t.institution !== "string") fail(`accounts.${label}`, `Name the account “${label}” and its bank.`);
        if (t.network !== undefined && !NETWORKS.includes(t.network as CreditCard["network"])) fail(`accounts.${label}`, "Choose the card network from the list.");
        for (const key of ["openingBalance", "limit", "statementDay", "dueDay"]) if (t[key] !== undefined && typeof t[key] !== "number") fail(`accounts.${label}`, `The ${key} must be a number.`);
      }
    }
  }
  if (input.newCategories !== undefined) {
    if (!Array.isArray(input.newCategories) || !input.newCategories.every((c) => isObject(c) && typeof c.key === "string" && typeof c.name === "string" && GROUPS.includes(c.group as CategoryGroup))) {
      fail("newCategories", "Each new category needs a key, a name and a group.");
    }
  }
  for (const key of ["tags", "payees"] as const) {
    const v = input[key];
    if (v !== undefined && (!isObject(v) || Object.keys(v).length > MAX_ENTRIES || !Object.values(v).every((x) => typeof x === "string"))) fail(key, `The ${key} must map text to a category.`);
  }
  if (input.transfers !== undefined && (!Array.isArray(input.transfers) || !input.transfers.every((t) => isObject(t) && typeof t.counterpart === "string"))) {
    fail("transfers", "Each transfer rule needs the other account.");
  }
  if (input.fallback !== undefined && !isObject(input.fallback)) fail("fallback", "The fallback categories must be an object.");
  if (input.method !== undefined && !METHODS.includes(input.method as PaymentMethod)) fail("method", "Choose how the rows were paid from the list.");
  if (input.rows !== undefined && (!isObject(input.rows) || Object.keys(input.rows).length > MAX_ENTRIES || !Object.values(input.rows).every(isObject))) fail("rows", "Row changes must be an object.");
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: input as unknown as ImportPlan };
}

/** The import's days: the first and last transaction dates it adds. */
export function importSpan(records: ImportRecords): { from: ISODate; to: ISODate } | undefined {
  const dates = records.transactions.map((t) => t.date).sort();
  return dates.length ? { from: dates[0], to: dates[dates.length - 1] } : undefined;
}

/* ───────────── The agent's plan changes ───────────── */

/**
 * `updatePlan` input: a change to the plan in the flat shape models fill in
 * most reliably, with lists where the plan has maps. Categories and accounts
 * may be named instead of given by id; `patchFromUpdate` resolves them.
 */
export interface ImportPlanUpdate {
  layout?: { [K in keyof ImportLayout]?: ImportLayout[K] | null };
  defaultAccount?: string | null;
  accounts?: {
    label: string;
    /** `unset` forgets the choice, so the user is asked again. */
    action: "existing" | "create" | "skip" | "unset";
    id?: string;
    type?: ImportAccountType;
    name?: string;
    institution?: string;
    mask?: string;
    openingBalance?: number;
    network?: CreditCard["network"];
    limit?: number;
    statementDay?: number;
    dueDay?: number;
  }[];
  newCategories?: NewImportCategory[];
  removeCategories?: string[];
  tags?: { tag: string; category: string | null }[];
  payees?: { key: string; category: string | null }[];
  transfers?: TransferRule[];
  fallback?: { expense?: string | null; income?: string | null };
  method?: PaymentMethod | null;
}

/** `updatePlan` output: how the changed plan reads the file, or why the change was refused. */
export type UpdatePlanResult = { ok: true; summary: ImportSummaryForAgent } | { ok: false; error: string; fields?: FieldErrors };

/**
 * `categorisePayees` output. The tool streams it: while it runs, each
 * preliminary output carries `progress` and the latest `decisions`, so a
 * client can show payees being filed as it happens. The final output has
 * every decision and no `progress`.
 */
export interface CategorisePayeesResult {
  filed: number;
  /** Payees the categoriser couldn't place: they stay with the fallback category. */
  unsure: number;
  examples: { payee: string; category: string }[];
  message?: string;
  summary?: ImportSummaryForAgent;
  /** What filed the payees: `decision`, the user's decision model, one request per payee (`./import-decisions`); `model`, the import's own model, in batches. Absent from older results. */
  engine?: "decision" | "model";
  /** The decision model's name, such as "Liquid d1.2 Ultra", when `engine` is `decision`. Absent from older results. */
  decider?: string;
  /** Only while it runs: how far it has got. */
  progress?: FilingProgress;
  /** While it runs, the latest decisions, newest last; when done, every decision, busiest payee first. */
  decisions?: PayeeDecision[];
  /** Payees and rows filed in each category so far, and those left (`category` null). */
  tallies?: FilingTally[];
}

export interface FilingProgress {
  /** Payees this call files. */
  total: number;
  /** Payees decided so far. */
  done: number;
  /** Payees whose decision is on its way, by name. */
  deciding: string[];
}

/** How one payee was filed. Names, not ids: it is for showing. */
export interface PayeeDecision {
  key: string;
  payee: string;
  rows: number;
  moneyIn: boolean;
  /** `filed` in `category`; `left` with the fallback category, for the agent or the user to settle; `failed`, the request was refused. */
  outcome: "filed" | "left" | "failed";
  category?: string;
  /** How likely the top choice is right, 0 to 1. Only from a decision model. */
  confidence?: number;
  /** The likeliest choices, most likely first, with their probabilities. `unsure` marks "none of these". Only from a decision model. */
  top?: { name: string; p: number; unsure?: true }[];
}

export interface FilingTally {
  /** The category's name, or null for payees left with the fallback category. */
  category: string | null;
  payees: number;
  rows: number;
}

/** Tallies of `decisions`, the busiest category first and the payees left last. */
export function filingTallies(decisions: readonly PayeeDecision[]): FilingTally[] {
  const by = new Map<string | null, FilingTally>();
  for (const d of decisions) {
    const category = d.outcome === "filed" ? (d.category ?? null) : null;
    const t = by.get(category) ?? { category, payees: 0, rows: 0 };
    t.payees += 1;
    t.rows += d.rows;
    by.set(category, t);
  }
  return [...by.values()].sort((a, b) => (a.category === null ? 1 : b.category === null ? -1 : b.rows - a.rows || b.payees - a.payees));
}

/** A category reference: an id, `new:<key>`, or a category's name, which becomes its id. */
export function resolveCategoryRef(ref: string, categories: readonly Category[], planned: readonly NewImportCategory[] = []): string {
  const r = ref.trim();
  if (r.startsWith(NEW) || categories.some((c) => c.id === r)) return r;
  const named = categories.find((c) => lower(c.name) === lower(r));
  if (named) return named.id;
  const plannedMatch = planned.find((c) => c.key === r || lower(c.name) === lower(r));
  return plannedMatch ? categoryRef(plannedMatch.key) : r;
}

/** The plan patch an `updatePlan` call describes, with names resolved to ids. */
export function patchFromUpdate(update: ImportPlanUpdate, data: Pick<WorkspaceData, "categories" | "cashAccounts" | "cards">, plan: ImportPlan): ImportPlanPatch {
  const planned = [...(plan.newCategories ?? []).filter((c) => !(update.removeCategories ?? []).includes(c.key)), ...(update.newCategories ?? [])];
  const cat = (ref: string | null | undefined) => (ref === null || ref === undefined ? ref : resolveCategoryRef(ref, data.categories, planned));
  const ledger = [...data.cashAccounts.map((a) => ({ id: a.id, names: [a.name, a.mask ? `${a.name} ••${a.mask}` : a.name] })), ...data.cards.map((c) => ({ id: c.id, names: [c.name, `${c.name} ••${c.mask}`] }))];
  const accountId = (ref: string) => ledger.find((a) => a.id === ref.trim() || a.names.some((n) => lower(n) === lower(ref)))?.id ?? ref.trim();

  const patch: ImportPlanPatch = {};
  if (update.layout) patch.layout = update.layout as Partial<ImportLayout>;
  if (update.defaultAccount !== undefined) patch.defaultAccount = update.defaultAccount?.trim() || null;
  if (update.accounts?.length) {
    patch.accounts = Object.fromEntries(
      update.accounts.map((a): [string, AccountTarget | null] => {
        if (a.action === "unset") return [a.label, null];
        if (a.action === "skip") return [a.label, { action: "skip" }];
        if (a.action === "existing") return [a.label, { action: "existing", id: accountId(a.id ?? a.name ?? "") }];
        return [
          a.label,
          {
            action: "create",
            type: a.type ?? "savings",
            name: (a.name ?? a.label).slice(0, 80),
            institution: (a.institution ?? a.label).slice(0, 80),
            ...(a.mask && { mask: a.mask.replace(/\D/g, "").slice(-4) }),
            ...(a.openingBalance !== undefined && { openingBalance: a.openingBalance }),
            ...(a.network && { network: a.network }),
            ...(a.limit !== undefined && { limit: a.limit }),
            ...(a.statementDay !== undefined && { statementDay: a.statementDay }),
            ...(a.dueDay !== undefined && { dueDay: a.dueDay }),
          },
        ];
      }),
    );
  }
  if (update.newCategories) patch.newCategories = update.newCategories.map((c) => ({ key: c.key.trim(), name: c.name.trim().slice(0, 60), group: c.group }));
  if (update.removeCategories) patch.removeCategories = update.removeCategories;
  if (update.tags) patch.tags = Object.fromEntries(update.tags.map((t) => [t.tag.replace(/^#\s*/, ""), cat(t.category) ?? null]));
  if (update.payees) patch.payees = Object.fromEntries(update.payees.map((p) => [p.key, cat(p.category) ?? null]));
  if (update.transfers) {
    patch.transfers = update.transfers.map((t) => ({ ...t, counterpart: plan.accounts[t.counterpart] || update.accounts?.some((a) => a.label === t.counterpart) ? t.counterpart : accountId(t.counterpart) }));
  }
  if (update.fallback) patch.fallback = { expense: cat(update.fallback.expense), income: cat(update.fallback.income) };
  if (update.method !== undefined) patch.method = update.method;
  return patch;
}
