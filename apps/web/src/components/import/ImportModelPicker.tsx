"use client";

import { formatUsd } from "@myfinancespace/core/format";
import {
  IMPORT_DECISION_MODELS,
  IMPORT_DEFAULT_DECISION_MODEL,
  IMPORT_DEFAULT_MODEL,
  IMPORT_MODELS,
  TYPICAL_DECISION_PAYEES,
  typicalDecisionCost,
  typicalImportCost,
} from "@myfinancespace/core/import-models";

/**
 * The two models statement imports run on, each an account preference and
 * each called through this app's AI Gateway: the agent model (`importModel`)
 * reads the statement and asks the questions, the decision model
 * (`importDecisionModel`) files payees one at a time. Used in Settings and on
 * the import page.
 */
export function ImportModelPicker({ value, onChange, name = "import-model" }: { value: string; onChange: (id: string) => void; name?: string }) {
  return (
    <ModelChoices
      legend="AI model for statement imports"
      hint="Works out the statement’s layout from some sample rows and its payee names (it reads the whole file if it’s a PDF or a picture), asks you what it can’t tell, and prepares the review. Every model runs through the Vercel AI Gateway, and only on providers and hosts that have agreed not to train on what they’re sent. Costs are approximate, for a statement of a few hundred rows; a PDF or a photo costs more."
      name={name}
      value={value}
      onChange={onChange}
      options={IMPORT_MODELS.map((m) => ({
        id: m.id,
        name: m.name,
        provider: m.provider,
        note: m.note,
        caution: m.readsDocuments ? undefined : "Spreadsheets and CSVs only: it can’t read PDFs or photos.",
        isDefault: m.id === IMPORT_DEFAULT_MODEL,
        openWeights: m.openWeights === true,
        cost: typicalImportCost(m),
        per: "a statement",
      }))}
    />
  );
}

export function DecisionModelPicker({ value, onChange, name = "import-decision-model" }: { value: string; onChange: (id: string) => void; name?: string }) {
  return (
    <ModelChoices
      legend="Decision model for sorting payees"
      hint="Gets each payee’s name and a couple of its rows, one payee at a time, and gives the odds for each of your categories. A payee is filed when one category is more likely than not; you settle the rest. Every model runs through the Vercel AI Gateway. Costs are approximate."
      name={name}
      value={value}
      onChange={onChange}
      options={IMPORT_DECISION_MODELS.map((m) => ({
        id: m.id,
        name: m.name,
        provider: m.provider,
        note: m.note,
        caution: m.noTraining ? undefined : `${m.provider} hasn’t agreed not to train on the payees it’s sent.`,
        isDefault: m.id === IMPORT_DEFAULT_DECISION_MODEL,
        cost: typicalDecisionCost(m),
        per: `${TYPICAL_DECISION_PAYEES} payees`,
      }))}
    />
  );
}

interface Choice {
  id: string;
  name: string;
  provider: string;
  note: string;
  caution?: string;
  isDefault: boolean;
  openWeights?: boolean;
  /** USD, as a decimal string. */
  cost: string;
  per: string;
}

function ModelChoices({ legend, hint, name, value, onChange, options }: { legend: string; hint: string; name: string; value: string; onChange: (id: string) => void; options: Choice[] }) {
  return (
    <fieldset className="py-3.5">
      <legend className="text-sm font-medium text-ink">{legend}</legend>
      <p className="mt-0.5 max-w-[60ch] text-xs text-ink-3">{hint}</p>
      <div className="mt-3 divide-y divide-rule border-y border-rule">
        {options.map((option) => (
          <label key={option.id} className="flex min-h-11 cursor-pointer items-center gap-3 px-2 py-2 hover:bg-paper-2 has-checked:bg-pen-wash">
            <input type="radio" name={name} value={option.id} checked={value === option.id} onChange={() => onChange(option.id)} className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-ink">
                {option.name}
                {option.isDefault && <span className="ml-2 text-xs font-normal text-pen">default</span>}
                {option.openWeights && <span className="ml-2 text-xs font-normal text-ink-3">open weights</span>}
              </span>
              <span className="block text-xs text-ink-3">
                {option.provider} · {option.note}
              </span>
              {option.caution && <span className="block text-xs text-ink-2">{option.caution}</span>}
            </span>
            <span className="num shrink-0 text-right text-sm text-ink-2">
              about {formatUsd(option.cost)}
              <span className="block text-xs text-ink-3">{option.per}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
