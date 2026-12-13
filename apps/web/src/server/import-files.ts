import "server-only";
import { inflateRawSync } from "node:zlib";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { IMPORT_MAX_ROWS, parseDelimited, type ImportFile, type ImportFormat, type ImportTable } from "@myfinancespace/core/imports";

/**
 * Reads an uploaded statement into tables of text (`ImportFile`) for
 * `imports.upload`. Spreadsheets and text formats are parsed here; PDFs and
 * pictures are transcribed by a model that reads documents (`readDocument`),
 * and the import marks them so the user checks the figures.
 *
 * Reads: .xlsx, .xls saved as HTML or as Excel 2003 XML (as most Indian banks
 * export it), .csv, .tsv, .txt, .ofx, .qfx, .json, .pdf, .png, .jpg, .webp.
 * A binary .xls from old Excel can't be read: the error asks for .xlsx or .csv.
 */

export type ImportFileErrorCode = "too_large" | "empty" | "unsupported_format" | "unreadable" | "reader_unavailable" | "reader_spreadsheets_only";

export class ImportFileError extends Error {
  constructor(
    readonly code: ImportFileErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ImportFileError";
  }
}

/* ───────────── Text ───────────── */

function decodeText(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(2)).swap16().toString("utf16le");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    // Older exports from Windows are often Windows-1252.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ndash: "–", mdash: "—", rupee: "₹" };

function decodeEntities(s: string): string {
  return s
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] === "#") {
        const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/_x([0-9A-F]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

const clean = (s: string) => s.replace(/[\s ]+/g, " ").trim();

/** Rows without trailing blank cells, and without blank rows at the end. */
function tidy(rows: string[][]): string[][] {
  const out = rows.slice(0, IMPORT_MAX_ROWS + 200).map((row) => {
    let end = row.length;
    while (end > 0 && !row[end - 1]) end -= 1;
    return row.slice(0, end);
  });
  while (out.length && !out[out.length - 1].length) out.pop();
  return out;
}

/* ───────────── Zip (for .xlsx) ───────────── */

const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

/** The files in a zip archive, inflated when read. Only what .xlsx needs: no ZIP64, no encryption. */
function unzip(buf: Buffer): Map<string, () => Buffer> {
  const floor = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= floor; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ImportFileError("unreadable", "This file looks like a spreadsheet but couldn’t be opened. Save it again as .xlsx or .csv and upload that.");
  const files = new Map<string, () => Buffer>();
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && at + 46 <= buf.length; n += 1) {
    if (buf.readUInt32LE(at) !== 0x02014b50) break;
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const extraLength = buf.readUInt16LE(at + 30);
    const commentLength = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    files.set(name, () => {
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES });
      throw new ImportFileError("unreadable", "This spreadsheet is compressed in a way that can’t be read. Save it again as .xlsx or .csv.");
    });
  }
  return files;
}

/* ───────────── .xlsx ───────────── */

/** Excel's built-in number formats that show dates. */
const DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

function isDateFormat(code: string): boolean {
  const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
  return /[dmy]/i.test(bare) && !/^general$/i.test(bare) && !/0|#/.test(bare);
}

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const attr = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];
const textOf = (xml: string) => decodeEntities([...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => m[1]).join(""));

function excelDate(serial: number, date1904: boolean): string {
  const ms = Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30) + Math.round(serial * 86_400_000);
  const iso = new Date(ms).toISOString();
  const time = iso.slice(11, 19);
  return time === "00:00:00" ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${time}`;
}

function readXlsx(buf: Buffer): ImportTable[] {
  const zip = unzip(buf);
  const read = (path: string) => zip.get(path)?.().toString("utf8");
  const workbook = read("xl/workbook.xml");
  if (!workbook) throw new ImportFileError("unsupported_format", "This zip file isn’t an Excel workbook. Upload the statement as .xlsx, .csv or PDF.");
  const date1904 = /date1904="(1|true)"/.test(workbook);
  const rels = new Map([...(read("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => [attr(m[1], "Id"), attr(m[1], "Target")]));
  const strings = [...(read("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, "")));

  const styles = read("xl/styles.xml") ?? "";
  const customFormats = new Map([...styles.matchAll(/<numFmt\b([^>]*)\/?>/g)].map((m) => [Number(attr(m[1], "numFmtId")), decodeEntities(attr(m[1], "formatCode") ?? "")]));
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
  const dateStyles = [...xfs.matchAll(/<xf\b([^>]*?)(?:\/>|>)/g)].map((m) => {
    const id = Number(attr(m[1], "numFmtId") ?? 0);
    return DATE_FORMAT_IDS.has(id) || (customFormats.has(id) && isDateFormat(customFormats.get(id)!));
  });

  const tables: ImportTable[] = [];
  for (const sheet of workbook.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = decodeEntities(attr(sheet[1], "name") ?? `Sheet ${tables.length + 1}`);
    const target = rels.get(attr(sheet[1], "r:id"));
    if (!target) continue;
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    const xml = read(path);
    if (!xml) continue;
    const rows: string[][] = [];
    for (const row of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      if (rows.length > IMPORT_MAX_ROWS + 200) break;
      const index = Number(attr(row[1], "r") ?? rows.length + 1) - 1;
      const cells: string[] = [];
      for (const c of (row[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(c[1], "r");
        const col = ref ? columnIndex(ref) : cells.length;
        const type = attr(c[1], "t");
        const body = c[2] ?? "";
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let value = "";
        if (type === "s" && v !== undefined) value = strings[Number(v)] ?? "";
        else if (type === "inlineStr") value = textOf(body);
        else if (type === "str" || type === "e") value = decodeEntities(v ?? "");
        else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
        else if (v !== undefined) {
          const n = Number(v);
          const style = Number(attr(c[1], "s") ?? 0);
          value = Number.isFinite(n) && dateStyles[style] && n > 0 ? excelDate(n, date1904) : Number.isFinite(n) ? String(Number(n.toPrecision(15))) : v;
        }
        cells[col] = clean(value);
      }
      while (rows.length < index) rows.push([]);
      rows[index] = Array.from(cells, (x) => x ?? "");
    }
    tables.push({ name, rows: tidy(rows) });
  }
  return tables;
}

/* ───────────── HTML tables and Excel 2003 XML (most bank ".xls" exports) ───────────── */

function readHtmlTables(html: string): ImportTable[] {
  const body = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "");
  const tables: ImportTable[] = [];
  for (const table of body.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = [...table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<tr\b|<\/table>|$)/gi)].map((tr) =>
      [...tr[1].matchAll(/<t([dh])\b([^>]*)>([\s\S]*?)(?=<t[dh]\b|<\/tr>|$)/gi)].flatMap((td) => {
        const text = clean(decodeEntities(td[3].replace(/<br\s*\/?>/gi, " ").replace(/<\/t[dh]>[\s\S]*$/i, "").replace(/<[^>]+>/g, " ")));
        const span = Math.min(20, Number(/colspan="?(\d+)/i.exec(td[2])?.[1] ?? 1));
        return [text, ...Array.from({ length: span - 1 }, () => "")];
      }),
    );
    if (rows.some((r) => r.some(Boolean))) tables.push({ name: `Table ${tables.length + 1}`, rows: tidy(rows) });
  }
  return tables;
}

function readSpreadsheetXml(xml: string): ImportTable[] {
  return [...xml.matchAll(/<(?:ss:)?Worksheet\b([^>]*)>([\s\S]*?)<\/(?:ss:)?Worksheet>/g)].map((sheet, i) => {
    const rows = [...sheet[2].matchAll(/<(?:ss:)?Row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:ss:)?Row>)/g)].map((row) => {
      const cells: string[] = [];
      for (const c of (row[1] ?? "").matchAll(/<(?:ss:)?Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:ss:)?Cell>)/g)) {
        const index = /ss:Index="(\d+)"/.exec(c[1])?.[1];
        if (index) while (cells.length < Number(index) - 1) cells.push("");
        const data = /<(?:ss:)?Data\b([^>]*)>([\s\S]*?)<\/(?:ss:)?Data>/.exec(c[2] ?? "");
        let value = data ? clean(decodeEntities(data[2].replace(/<[^>]+>/g, ""))) : "";
        if (data && /DateTime/.test(data[1])) value = value.replace(/T00:00:00(\.000)?$/, "").replace("T", " ");
        cells.push(value);
      }
      return cells;
    });
    return { name: decodeEntities(/ss:Name="([^"]*)"/.exec(sheet[1])?.[1] ?? `Sheet ${i + 1}`), rows: tidy(rows) };
  });
}

/* ───────────── OFX / QFX ───────────── */

function readOfx(text: string): ImportTable[] {
  const field = (block: string, name: string) => clean(decodeEntities(new RegExp(`<${name}>([^<\\r\\n]*)`, "i").exec(block)?.[1] ?? ""));
  const account = field(text, "ACCTID");
  const label = account ? `Account ••${account.replace(/\D/g, "").slice(-4) || account.slice(-4)}` : "";
  const rows = [...text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi)].map((m) => [
    field(m[1], "DTPOSTED").slice(0, 8),
    field(m[1], "NAME") || field(m[1], "PAYEE"),
    field(m[1], "MEMO"),
    field(m[1], "TRNAMT"),
    field(m[1], "FITID") || field(m[1], "CHECKNUM"),
    field(m[1], "TRNTYPE"),
    label,
  ]);
  if (!rows.length) throw new ImportFileError("empty", "This OFX file has no transactions in it.");
  return [{ name: "Transactions", rows: [["Date", "Description", "Memo", "Amount", "Reference", "Type", "Account"], ...rows] }];
}

/* ───────────── JSON ───────────── */

function readJson(text: string): ImportTable[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ImportFileError("unreadable", "This JSON file couldn’t be read. Check it isn’t cut short.");
  }
  const find = (v: unknown, depth: number): Record<string, unknown>[] | undefined => {
    if (Array.isArray(v) && v.length && v.every((x) => typeof x === "object" && x !== null && !Array.isArray(x))) return v as Record<string, unknown>[];
    if (depth > 3 || typeof v !== "object" || v === null) return undefined;
    for (const child of Object.values(v)) {
      const found = find(child, depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  const list = find(value, 0);
  if (!list) throw new ImportFileError("unsupported_format", "This JSON file has no list of transactions in it.");
  const flat = list.slice(0, IMPORT_MAX_ROWS).map((item) => {
    const out: Record<string, string> = {};
    for (const [key, v] of Object.entries(item)) {
      if (v !== null && typeof v === "object" && !Array.isArray(v)) {
        for (const [inner, w] of Object.entries(v)) if (w === null || typeof w !== "object") out[`${key}.${inner}`] = String(w ?? "");
      } else if (!Array.isArray(v)) out[key] = String(v ?? "");
    }
    return out;
  });
  const header = [...new Set(flat.slice(0, 500).flatMap((o) => Object.keys(o)))];
  return [{ name: "Transactions", rows: [header, ...flat.map((o) => header.map((k) => clean(o[k] ?? "")))] }];
}

/* ───────────── PDFs and pictures ───────────── */

const transcription = z.object({
  details: z.array(z.string()).describe("Statement details printed outside the table, one per line: bank, account type, last 4 digits of the account or card number, statement period, opening and closing balance. Not the holder's address or phone number."),
  tables: z.array(
    z.object({
      name: z.string(),
      rows: z.array(z.array(z.string())).describe("The table's header row first, then every row in order. Each cell exactly as printed."),
    }),
  ),
});

const READER_PROMPT = `Transcribe the transaction tables in this bank, card or wallet statement.
- Copy every transaction row on every page, in order. Never summarise, skip, merge or reorder rows, and never make one up.
- Keep each cell exactly as printed: dates, amounts with their commas, decimals, minus signs and Dr/Cr marks, and the full narration. A narration that wraps onto several lines is one cell.
- Repeat the header row only once per table, at the top, even if it is printed on every page.
- Leave out page headers and footers, running totals and legal text. Put the statement's own details (bank, account type, the last 4 digits of the account or card number, period, opening and closing balance) in details.`;

/**
 * PDFs and photos of statements are read by the agent model the user chose
 * for imports, when it takes files (`readsDocuments`).
 */
async function readDocument(bytes: Buffer, mediaType: string, reader: DocumentReader): Promise<{ tables: ImportTable[] }> {
  if (reader.spreadsheetsOnly) {
    throw new ImportFileError(
      "reader_spreadsheets_only",
      `${reader.spreadsheetsOnly} reads spreadsheets and CSVs only. Choose a model that reads PDFs and photos under “AI models”, or upload the statement as .xlsx or .csv.`,
    );
  }
  if (!reader.model) {
    throw new ImportFileError("reader_unavailable", "Reading PDFs and pictures needs an AI model, which isn’t set up here. Upload the statement as .xlsx or .csv instead.");
  }
  const { output } = await generateText({
    model: reader.model,
    output: Output.object({ schema: transcription }),
    messages: [{ role: "user", content: [{ type: "text", text: READER_PROMPT }, { type: "file", data: bytes, mediaType }] }],
    maxOutputTokens: 60_000,
    abortSignal: AbortSignal.any([reader.signal, AbortSignal.timeout(110_000)]),
  });
  const tables = output.tables.filter((t) => t.rows.length).map((t) => ({ name: t.name || "Transactions", rows: tidy(t.rows.map((r) => r.map(clean))) }));
  if (!tables.length) throw new ImportFileError("empty", "No transactions could be read from this file. If it’s a scan, try a clearer picture, or download the statement as .xlsx or .csv.");
  return { tables: output.details.length ? [...tables, { name: "Statement details", rows: output.details.map((d) => [clean(d)]) }] : tables };
}

/* ───────────── Sniffing the format ───────────── */

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", heic: "image/heic" };

/** What reads PDFs and pictures: the user's import model (undefined in tests that read only spreadsheets), and the request's signal. */
export interface DocumentReader {
  model: LanguageModel | undefined;
  /** The name of the user's model when it can't read PDFs or pictures. */
  spreadsheetsOnly?: string;
  signal: AbortSignal;
}

/** The file's tables, read according to what its bytes are, whatever its name says. */
export async function readImportFile(file: { name: string; type: string; bytes: Buffer }, reader: DocumentReader): Promise<ImportFile> {
  const { bytes } = file;
  const fileName = file.name.slice(0, 200) || "statement";
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase() ?? "";
  if (!bytes.length) throw new ImportFileError("empty", "This file is empty.");

  const done = (format: ImportFormat, tables: ImportTable[], readByModel = false): ImportFile => {
    const kept = tables.filter((t) => t.rows.some((r) => r.some(Boolean)));
    if (!kept.length) throw new ImportFileError("empty", "No rows could be found in this file.");
    return { fileName, format, tables: kept, ...(readByModel && { readByModel }) };
  };

  if (bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return done("xlsx", readXlsx(bytes));
  if (bytes.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) {
    throw new ImportFileError("unsupported_format", "This is an old binary Excel file (.xls), which can’t be read here. Open it in Excel or Google Sheets, save it as .xlsx or .csv, and upload that.");
  }
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return done("pdf", (await readDocument(bytes, "application/pdf", reader)).tables, true);
  const imageType =
    bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : bytes.subarray(8, 12).toString("latin1") === "WEBP" ? "image/webp" : file.type.startsWith("image/") ? file.type : IMAGE_TYPES[ext];
  if (imageType) return done("image", (await readDocument(bytes, imageType, reader)).tables, true);

  const text = decodeText(bytes);
  const head = text.slice(0, 4000);
  if (/urn:schemas-microsoft-com:office:spreadsheet/i.test(head) || /<(ss:)?Workbook\b/.test(head)) return done("xml", readSpreadsheetXml(text));
  if (/<table\b/i.test(text.slice(0, 200_000))) return done("html", readHtmlTables(text));
  if (/^\s*OFXHEADER|<OFX>/i.test(head)) return done("ofx", readOfx(text));
  if (/^\s*[[{]/.test(head)) return done("json", readJson(text));
  if (text.includes("\u0000")) throw new ImportFileError("unsupported_format", "This file type can’t be read. Upload the statement as .xlsx, .csv, .pdf or a picture.");
  return done("csv", [{ name: fileName.replace(/\.[^.]+$/, ""), rows: tidy(parseDelimited(text)) }]);
}
