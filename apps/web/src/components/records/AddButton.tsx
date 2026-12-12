"use client";

import { Plus } from "lucide-react";
import type { Collection } from "@myfinancespace/core/records";
import { cx } from "@/components/ui/cx";
import { addRecord, useUI } from "@/components/workspace/state";

/** Opens the form that adds a record to `collection`. */
export function AddButton({
  collection,
  label,
  preset,
  primary = false,
  small = false,
}: {
  collection: Collection;
  label: string;
  preset?: Record<string, unknown>;
  primary?: boolean;
  small?: boolean;
}) {
  const { inspect } = useUI();
  return (
    <button
      type="button"
      className={cx("btn min-h-11 sm:min-h-0", primary && "btn-primary", small && "btn-sm")}
      onClick={() => inspect(collection === "transactions" ? { kind: "new-transaction", id: "new" } : addRecord(collection, preset))}
    >
      <Plus size={14} strokeWidth={2.4} aria-hidden /> {label}
    </button>
  );
}
