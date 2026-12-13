import { commitImport } from "@/server/imports";

/** A long statement is hundreds of rows to check and store. */
export const maxDuration = 60;

/**
 * imports.commit: `{ plan, ids }` (`ImportCommit`). The server rebuilds the
 * records from its copy of the file with the core's `planImport`, validates
 * each one, and stores them together. A retry returns the committed import.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return commitImport(request, (await params).id);
}
