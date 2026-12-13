"use client";

import { useSearchParams } from "next/navigation";

/** What the side panel shows: one row of the statement, or the rows of one bucket (a category, a lane, or `asked`). */
export type Focus = { kind: "row"; row: number } | { kind: "bucket"; key: string };

/** The open panel, from the address (`?row=12`, `?bucket=<id>`), so it survives a reload and can be linked to (Article 8). */
export function useFocus(): Focus | null {
  const params = useSearchParams();
  const row = params.get("row");
  const bucket = params.get("bucket");
  return row !== null && /^\d+$/.test(row) ? { kind: "row", row: Number(row) } : bucket ? { kind: "bucket", key: bucket } : null;
}

/** Open a panel, or close it with `null`: the history API, which Next.js folds into its router without a round trip to the server. */
export function writeFocus(next: Focus | null) {
  const query = new URLSearchParams(window.location.search);
  query.delete("row");
  query.delete("bucket");
  if (next?.kind === "row") query.set("row", String(next.row));
  if (next?.kind === "bucket") query.set("bucket", next.key);
  const search = query.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`);
}

export const sameFocus = (a: Focus | null, b: Focus | null) =>
  a === b || (a?.kind === "row" && b?.kind === "row" && a.row === b.row) || (a?.kind === "bucket" && b?.kind === "bucket" && a.key === b.key);
