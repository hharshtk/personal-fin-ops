import { deleteImport, getImport } from "@/server/imports";

type Params = { params: Promise<{ id: string }> };

/** imports.get: the import, its file as tables of text, and its plan. */
export async function GET(request: Request, { params }: Params) {
  return getImport(request, (await params).id);
}

/**
 * imports.delete: undoes a committed import (its transactions, and the
 * accounts and categories it added that nothing else uses) or discards a
 * draft. `POST /api/v1/imports/<id>/restore` undoes it.
 */
export async function DELETE(request: Request, { params }: Params) {
  return deleteImport(request, (await params).id);
}
