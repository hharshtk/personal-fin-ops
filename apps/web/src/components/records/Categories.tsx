"use client";

import { Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { CATEGORY_GROUPS, STARTER_CATEGORIES } from "@myfinancespace/core/records";
import { Money } from "@/components/ui/money";
import { useWorkspace } from "@/components/workspace/data";
import { addRecord, editRecord, newRecordId, useRecords, useUI } from "@/components/workspace/state";

/**
 * Adds the common categories the account doesn't have yet, when the user asks.
 * Nothing is added without asking.
 */
export function useAddStarterCategories() {
  const ws = useWorkspace();
  const records = useRecords();
  const { toast } = useUI();
  const missing = STARTER_CATEGORIES.filter((c) => !ws.categories.some((have) => have.name.toLowerCase() === c.name.toLowerCase()));
  return {
    missing,
    add: () => {
      for (const c of missing) void records.create("categories", { ...c, id: newRecordId() });
      toast({ message: `Added ${missing.length} categories. Rename, budget or delete any of them in Settings.`, tone: "success" });
    },
  };
}

/** The account's categories, grouped, with add, edit and delete. */
export function CategoriesSection() {
  const ws = useWorkspace();
  const records = useRecords();
  const { inspect } = useUI();
  const starter = useAddStarterCategories();

  return (
    <section id="categories" aria-labelledby="h-categories" className="scroll-mt-16">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 id="h-categories" className="section-title">
          Categories
        </h2>
        <div className="flex flex-wrap gap-2">
          {starter.missing.length > 0 && ws.categories.length > 0 && (
            <button type="button" className="btn btn-sm min-h-11 sm:min-h-0" onClick={starter.add}>
              <Sparkles size={13} aria-hidden /> Add the common ones you don’t have
            </button>
          )}
          <button type="button" className="btn btn-sm min-h-11 sm:min-h-0" onClick={() => inspect(addRecord("categories"))}>
            <Plus size={13} aria-hidden /> Add category
          </button>
        </div>
      </div>
      {!ws.categories.length ? (
        <div className="border-t border-rule py-4">
          <p className="text-sm text-ink-2">Transactions and bills need a category. Start from a common set, or add your own.</p>
          <p className="mt-1 text-xs text-ink-3">{STARTER_CATEGORIES.map((c) => c.name).join(", ")}.</p>
          <button type="button" className="btn btn-primary mt-3 min-h-11 sm:min-h-0" onClick={starter.add}>
            <Sparkles size={14} aria-hidden /> Add these {STARTER_CATEGORIES.length} categories
          </button>
        </div>
      ) : (
        CATEGORY_GROUPS.map((group) => {
          const list = ws.categories.filter((c) => c.group === group.value);
          if (!list.length) return null;
          return (
            <div key={group.value} className="border-t border-rule py-3">
              <h3 className="mb-1.5 text-xs font-semibold text-ink-3">{group.label}</h3>
              <ul>
                {list.map((c) => (
                  <li key={c.id} className="flex min-h-11 items-center gap-3 sm:min-h-9">
                    <button type="button" className="min-w-0 flex-1 truncate text-left text-sm text-ink hover:text-pen" onClick={() => inspect({ kind: "category", id: c.id })}>
                      {c.name}
                    </button>
                    {c.budget ? (
                      <span className="text-xs text-ink-3">
                        <Money value={c.budget} /> a month
                      </span>
                    ) : null}
                    <button type="button" className="btn btn-ghost btn-icon min-h-11 min-w-11 sm:min-h-0 sm:min-w-0" aria-label={`Edit ${c.name}`} onClick={() => inspect(editRecord("categories", c.id))}>
                      <Pencil size={14} aria-hidden />
                    </button>
                    <button type="button" className="btn btn-ghost btn-icon min-h-11 min-w-11 sm:min-h-0 sm:min-w-0" aria-label={`Delete ${c.name}`} onClick={() => records.remove("categories", c.id, { label: c.name })}>
                      <Trash2 size={14} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })
      )}
    </section>
  );
}
