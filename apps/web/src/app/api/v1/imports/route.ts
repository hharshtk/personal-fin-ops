import { listImports, uploadImport } from "@/server/imports";

/** Reading a PDF or a photo of a statement takes a model a minute or more. */
export const maxDuration = 180;

/**
 * imports.upload: `multipart/form-data` with `id` (a UUIDv7 the client made,
 * Article 6) and `file`, a statement of up to 10 MB in .xlsx, .csv, .tsv,
 * .ofx, .json, HTML or XML .xls, .pdf, or a picture. Answers 201 with the
 * import (`ImportDetail` in `@myfinancespace/core/imports`): the file as
 * tables of text, and a first plan.
 */
export async function POST(request: Request) {
  return uploadImport(request);
}

/** imports.list: the caller's imports, newest first, a page at a time (`?cursor=&limit=`). */
export async function GET(request: Request) {
  return listImports(request);
}
