/**
 * Failures the repositories report. `code` is stable and machine-readable, so
 * the API can map it straight into its error shape (Article 4).
 */
export type StorageErrorCode =
  /** No live record with that id belongs to this user. */
  | "not_found"
  /** The id is already taken by a record this user cannot see. */
  | "id_conflict"
  /** The record can't be stored as given, for example a link to an unsupported kind. */
  | "invalid_record"
  /** A page cursor that this API did not issue. */
  | "invalid_cursor";

export class StorageError extends Error {
  constructor(
    readonly code: StorageErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "StorageError";
  }
}

export const notFound = (what: string, id: string) => new StorageError("not_found", `No ${what} with id ${id}`);
export const idConflict = (what: string, id: string) => new StorageError("id_conflict", `The ${what} id ${id} is already in use`);
