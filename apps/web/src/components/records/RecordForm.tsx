"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { formatMoney } from "@myfinancespace/core/format";
import { COLLECTION_KINDS, RECORD_NOUNS, validateRecord, type AnyRecord, type Collection, type FieldErrors, type Option, type RecordTypes, type Validation } from "@myfinancespace/core/records";
import type { Workspace } from "@myfinancespace/core/workspace";
import { cx } from "@/components/ui/cx";
import { useWorkspace } from "@/components/workspace/data";
import { newRecordId, useRecords, useUI, type InspectTarget } from "@/components/workspace/state";

/* ───────────── What a form is made of ───────────── */

/** One row of money set aside for a goal: `ref` is `account:<id>` or `holding:<id>`. */
export interface AllocationDraft {
  key: string;
  ref: string;
  amount: string;
}

/** What the user has typed so far. Numbers stay text until the core validates them. */
export type Draft = Record<string, string | boolean | AllocationDraft[] | undefined>;

export interface FieldSpec {
  key: string;
  label: string;
  type: "text" | "money" | "number" | "date" | "select" | "checkbox" | "textarea" | "allocations";
  /** The record fields whose errors this one shows, when they aren't `key`: a field derived from this one, say. */
  errorKey?: string | string[];
  options?: readonly Option[];
  /** An optional select's empty choice. */
  none?: string;
  optional?: boolean;
  /** Half the width beside another half field, from 640 px up. */
  half?: boolean;
  hint?: ReactNode;
  placeholder?: string;
  maxLength?: number;
  max?: string;
  min?: string;
  /** Money that may be negative, such as an overdrawn balance. */
  signed?: boolean;
  /** Choices for the allocation rows. */
  refs?: readonly Option[];
}

export interface Saved {
  message: string;
  action?: { label: string; target: InspectTarget };
}

export interface FormSpec<C extends Collection> {
  collection: C;
  /** A line under the title of a new record's form. */
  intro?: string;
  /** Why this record can't be added yet, and what to add first. */
  blocked?: (ws: Workspace) => { message: string; action?: { label: string; target: InspectTarget } } | undefined;
  blank: (ws: Workspace, preset?: Record<string, unknown>) => Draft;
  fromRecord: (record: RecordTypes[C], ws: Workspace) => Draft;
  fields: (draft: Draft, ws: Workspace, editing: boolean) => FieldSpec[];
  /** The record's fields as entered, for the core's `validateRecord`. */
  toInput: (draft: Draft, ws: Workspace) => Record<string, unknown>;
  /** Checks only a client holding the other records can make early, such as a duplicate name. The server enforces them too. */
  check?: (record: RecordTypes[C], ws: Workspace, editing: boolean) => FieldErrors;
  saved?: (record: RecordTypes[C], ws: Workspace, created: boolean) => Saved;
}

/* ───────────── Draft helpers ───────────── */

export const text = (v: unknown) => (v === undefined || v === null ? "" : String(v));
export const draftText = (draft: Draft, key: string) => (typeof draft[key] === "string" ? (draft[key] as string) : "");
export const draftBool = (draft: Draft, key: string) => draft[key] === true;
/** A typed amount, negated, or the text as typed so the core can say what's wrong with it. */
export function negated(value: string): number | string | undefined {
  if (!value.trim()) return undefined;
  const n = Number(value.replace(/,/g, ""));
  return Number.isFinite(n) ? -n + 0 : value;
}
const typedNumber = (value: string) => Number(value.replace(/,/g, ""));

/** The patch that makes `current` into `next`: every field of `next`, and `null` for each field it drops. */
function replacementPatch(current: object, next: object): Record<string, unknown> {
  const patch: Record<string, unknown> = Object.fromEntries(Object.keys(current).map((key) => [key, null]));
  return { ...patch, ...next };
}

/* ───────────── The form ───────────── */

/**
 * Adds or edits one record of any collection, from its `FormSpec`. The core
 * validates what was typed (the server runs the same check), and the change
 * saves through the API as a command.
 */
export function RecordForm<C extends Collection>({
  spec,
  recordId,
  preset,
  newId,
}: {
  spec: FormSpec<C>;
  recordId?: string;
  preset?: Record<string, unknown>;
  /** The id a new record gets, for a caller that watches for it to be saved. */
  newId?: string;
}) {
  const ws = useWorkspace();
  const records = useRecords();
  const { closeInspector, inspect } = useUI();
  const noun = RECORD_NOUNS[spec.collection];
  const existing = recordId ? records.get(spec.collection, recordId) : undefined;

  if (recordId && !existing) {
    return (
      <div className="px-5 py-4">
        <h2 className="text-lg font-semibold text-ink">This {noun} is gone</h2>
        <p className="mt-1 text-sm text-ink-3">It was deleted, here or on another device.</p>
        <button type="button" className="btn mt-4 min-h-11 sm:min-h-0" onClick={closeInspector}>
          Close
        </button>
      </div>
    );
  }
  const blocked = existing ? undefined : spec.blocked?.(ws);
  if (blocked) {
    return (
      <div className="px-5 py-4">
        <h2 className="text-lg font-semibold text-ink">Add {article(noun)} {noun}</h2>
        <p className="mt-1 text-sm text-ink-3">{blocked.message}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {blocked.action && (
            <button type="button" className="btn btn-primary min-h-11 sm:min-h-0" onClick={() => inspect(blocked.action!.target)}>
              <Plus size={14} aria-hidden /> {blocked.action.label}
            </button>
          )}
          <button type="button" className="btn min-h-11 sm:min-h-0" onClick={closeInspector}>
            Close
          </button>
        </div>
      </div>
    );
  }
  return <FormBody key={recordId ?? `new-${newId ?? ""}-${JSON.stringify(preset ?? {})}`} spec={spec} existing={existing} preset={preset} newId={newId} />;
}

function article(noun: string) {
  return /^[aeiou]/i.test(noun) ? "an" : "a";
}

function FormBody<C extends Collection>({ spec, existing, preset, newId }: { spec: FormSpec<C>; existing?: RecordTypes[C]; preset?: Record<string, unknown>; newId?: string }) {
  const ws = useWorkspace();
  const records = useRecords();
  const { inspect, inspectorBack, canGoBack, closeInspector, toast } = useUI();
  const uid = useId();
  const editing = Boolean(existing);
  const noun = RECORD_NOUNS[spec.collection];
  const [id] = useState(() => existing?.id ?? newId ?? newRecordId());
  const [draft, setDraft] = useState<Draft>(() => (existing ? spec.fromRecord(existing, ws) : spec.blank(ws, preset)));
  const [submitted, setSubmitted] = useState(false);
  const set = (key: string, value: Draft[string]) => setDraft((d) => ({ ...d, [key]: value }));
  const fields = spec.fields(draft, ws, editing);

  function build(): Validation<RecordTypes[C]> {
    const input = { ...(existing ?? {}), ...spec.toInput(draft, ws), id };
    const checked = validateRecord(spec.collection, input, { today: ws.today, creating: !editing });
    if (!checked.ok) return checked;
    const extra = spec.check?.(checked.value, ws, editing) ?? {};
    return Object.keys(extra).length ? { ok: false, errors: extra } : checked;
  }

  const result = submitted ? build() : undefined;
  const errors: FieldErrors = result && !result.ok ? result.errors : {};
  const keysOf = (f: FieldSpec) => (f.errorKey === undefined ? [f.key] : [f.errorKey].flat());
  const errorOf = (f: FieldSpec) => keysOf(f).map((key) => errors[key]).find(Boolean);
  const shownKeys = new Set(fields.flatMap(keysOf));
  const otherErrors = Object.entries(errors).filter(([key, message]) => message && !shownKeys.has(key));

  function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    const checked = build();
    if (!checked.ok) {
      const first = fields.find((f) => keysOf(f).some((key) => checked.errors[key]));
      if (first) document.getElementById(`${uid}-${first.key}`)?.focus();
      return;
    }
    const record = checked.value as AnyRecord;
    if (existing) void records.update(spec.collection, id, replacementPatch(existing, record));
    else void records.create(spec.collection, record);
    const saved = spec.saved?.(checked.value, ws, !existing);
    const name = "name" in record && typeof record.name === "string" ? record.name : undefined;
    toast({
      message: saved?.message ?? `${capital(noun)} ${existing ? "saved" : "added"}${name ? ` · ${name}` : ""}`,
      tone: "success",
      action: saved?.action && { label: saved.action.label, run: () => inspect(saved.action!.target) },
    });
    inspect({ kind: COLLECTION_KINDS[spec.collection], id: record.id });
  }

  const cancel = () => (editing && canGoBack ? inspectorBack() : closeInspector());

  return (
    <form onSubmit={submit} noValidate className="px-5 py-4">
      <h2 className="text-lg font-semibold text-ink">{editing ? `Edit ${noun}` : `Add ${article(noun)} ${noun}`}</h2>
      {!editing && spec.intro && <p className="mt-1 text-sm text-ink-3">{spec.intro}</p>}

      <div className="mt-4 grid grid-cols-2 gap-3">
        {fields.map((field) => (
          <Field
            key={field.key}
            uid={uid}
            field={field}
            draft={draft}
            set={set}
            error={errorOf(field)}
            autoFocus={field === fields.find((f) => f.type === "text")}
          />
        ))}
      </div>

      {otherErrors.length > 0 && (
        <ul role="alert" className="mt-3 space-y-1 text-xs text-red">
          {otherErrors.map(([key, message]) => (
            <li key={key}>{message}</li>
          ))}
        </ul>
      )}

      <div className="mt-5 flex gap-2 border-t border-rule pt-4">
        <button type="submit" className="btn btn-primary min-h-11 sm:min-h-0">
          {editing ? "Save changes" : `Add ${noun}`}
        </button>
        <button type="button" className="btn min-h-11 sm:min-h-0" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function capital(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/* ───────────── Fields ───────────── */

function Field({ uid, field, draft, set, error, autoFocus }: { uid: string; field: FieldSpec; draft: Draft; set: (key: string, value: Draft[string]) => void; error?: string; autoFocus?: boolean }) {
  const id = `${uid}-${field.key}`;
  const errorId = `${id}-err`;
  const value = draftText(draft, field.key);
  const described = [error && errorId, field.hint && `${id}-hint`].filter(Boolean).join(" ") || undefined;
  const common = { id, "aria-invalid": Boolean(error) || undefined, "aria-describedby": described };
  const label = (
    <label className="field-label" htmlFor={id}>
      {field.label}
      {field.optional && <span className="font-normal text-ink-3"> (optional)</span>}
    </label>
  );
  const message = (
    <>
      {error && (
        <p id={errorId} className="mt-1 text-xs text-red">
          {error}
        </p>
      )}
      {field.hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-ink-3">
          {field.hint}
        </p>
      )}
    </>
  );

  let control: ReactNode;
  switch (field.type) {
    case "checkbox":
      return (
        <div className="col-span-2">
          <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-1 text-sm text-ink sm:min-h-0" htmlFor={id}>
            <input
              id={id}
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-pen"
              checked={draftBool(draft, field.key)}
              onChange={(e) => set(field.key, e.target.checked)}
              aria-describedby={field.hint ? `${id}-hint` : undefined}
            />
            <span>
              {field.label}
              {field.hint && (
                <span id={`${id}-hint`} className="block text-xs text-ink-3">
                  {field.hint}
                </span>
              )}
            </span>
          </label>
        </div>
      );
    case "select":
      control = (
        <select {...common} className="select" value={value} onChange={(e) => set(field.key, e.target.value)}>
          {(field.optional || !value) && <option value="">{field.none ?? (field.optional ? "None" : "Choose…")}</option>}
          {field.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
      break;
    case "textarea":
      control = <textarea {...common} className="input min-h-16 resize-y" value={value} placeholder={field.placeholder} maxLength={field.maxLength} onChange={(e) => set(field.key, e.target.value)} />;
      break;
    case "date":
      control = <input {...common} type="date" className="input num" value={value} min={field.min ?? "1900-01-01"} max={field.max ?? "2199-12-31"} onChange={(e) => set(field.key, e.target.value)} />;
      break;
    case "money":
    case "number": {
      const money = field.type === "money";
      control = (
        <>
          <input
            {...common}
            className="input num"
            inputMode="decimal"
            autoComplete="off"
            placeholder={field.placeholder ?? (money ? "0" : undefined)}
            value={value}
            onChange={(e) => set(field.key, e.target.value.replace(field.signed ? /[^\d.,-]/g : /[^\d.,]/g, ""))}
          />
          {money && value && !error && Number.isFinite(typedNumber(value)) && <p className="mt-1 text-xs text-ink-3">{formatMoney(typedNumber(value))}</p>}
        </>
      );
      break;
    }
    case "allocations":
      return (
        <div className="col-span-2">
          <AllocationRows field={field} rows={(draft[field.key] as AllocationDraft[] | undefined) ?? []} set={(rows) => set(field.key, rows)} error={error} />
        </div>
      );
    default:
      control = (
        <input
          {...common}
          className="input"
          value={value}
          placeholder={field.placeholder}
          maxLength={field.maxLength}
          inputMode={field.key === "mask" ? "numeric" : undefined}
          autoComplete="off"
          autoFocus={autoFocus}
          onChange={(e) => set(field.key, e.target.value)}
        />
      );
  }

  return (
    <div className={cx(field.half ? "col-span-2 sm:col-span-1" : "col-span-2")}>
      {label}
      {control}
      {message}
    </div>
  );
}

function AllocationRows({ field, rows, set, error }: { field: FieldSpec; rows: AllocationDraft[]; set: (rows: AllocationDraft[]) => void; error?: string }) {
  const uid = useId();
  const refs = field.refs ?? [];
  const update = (key: string, patch: Partial<AllocationDraft>) => set(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <fieldset>
      <legend className="field-label">
        {field.label}
        <span className="font-normal text-ink-3"> (optional)</span>
      </legend>
      {field.hint && <p className="-mt-0.5 mb-2 text-xs text-ink-3">{field.hint}</p>}
      <ul className="space-y-2">
        {rows.map((row, index) => (
          <li key={row.key} className="flex items-start gap-2">
            <select
              className="select min-w-0 flex-1"
              value={row.ref}
              aria-label={`Account or holding ${index + 1}`}
              onChange={(e) => update(row.key, { ref: e.target.value })}
            >
              <option value="">Choose…</option>
              {refs.map((o) => (
                <option key={o.value} value={o.value} disabled={o.value !== row.ref && rows.some((r) => r.ref === o.value)}>
                  {o.label}
                </option>
              ))}
            </select>
            <input
              id={`${uid}-${index}`}
              className="input num w-32 shrink-0"
              inputMode="decimal"
              placeholder="₹ amount"
              aria-label={`Amount set aside ${index + 1}`}
              value={row.amount}
              onChange={(e) => update(row.key, { amount: e.target.value.replace(/[^\d.,]/g, "") })}
            />
            <button type="button" className="btn btn-ghost btn-icon min-h-11 min-w-11 sm:min-h-0 sm:min-w-0" aria-label={`Remove row ${index + 1}`} onClick={() => set(rows.filter((r) => r.key !== row.key))}>
              <X size={14} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {refs.length > rows.length && (
        <button type="button" className="btn btn-sm mt-2 min-h-11 sm:min-h-0" onClick={() => set([...rows, { key: newRecordId(), ref: "", amount: "" }])}>
          <Plus size={13} aria-hidden /> Add an account or holding
        </button>
      )}
      {!refs.length && <p className="text-xs text-ink-3">Add an account or investment first to set money aside for this goal.</p>}
      {error && <p className="mt-1 text-xs text-red">{error}</p>}
    </fieldset>
  );
}
