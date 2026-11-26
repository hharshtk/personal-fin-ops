import { randomBytes } from "node:crypto";
import { uuidv7 } from "@myfinancespace/core/ids";

/** A UUIDv7 for a record the server creates itself (CONSTITUTION.md, Article 6). */
export function newId(): string {
  return uuidv7(Date.now(), randomBytes(10));
}
