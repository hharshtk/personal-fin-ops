"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { draftChoices, resolveProposedTransaction, type ProposalField, type ProposalOutcome, type TransactionProposal } from "@myfinancespace/core/assistant";
import { formatMoney } from "@myfinancespace/core/format";
import { DRAFT_METHODS, draftAmount, validateTransactionDraft, type TransactionDraft, type TransactionDraftErrors, type TransactionKind } from "@myfinancespace/core/transactions";
import type { PaymentMethod } from "@myfinancespace/core/types";
import { TransactionPrerequisites, useCanAddTransaction } from "@/components/inspector/TransactionForm";
import { cx } from "@/components/ui/cx";
import { useWorkspace } from "@/components/workspace/data";
import { useLedger, useUI } from "@/components/workspace/state";

interface Item {
  key: number;
  draft: TransactionDraft;
  /** Fields filled in for the user, which they haven't looked at yet. */
  guessed: ProposalField[];
}

const KIND_LABELS: Record<TransactionKind, string> = { expense: "Money out", income: "Money in", transfer: "Transfer" };

/** Draft errors under the names of the fields that show them. */
const ERROR_FIELDS: Record<keyof TransactionDraftErrors, string> = {
  amount: "amount",
  date: "date",
  description: "description",
  category: "category",
  account: "account",
  toAccount: "toAccount",
};

/** Choices as one-tap buttons, most likely first; the rest in a menu. */
function Choices({
  id,
  labelledBy,
  options,
  value,
  visible = 4,
  describedBy,
  onChange,
}: {
  id: string;
  labelledBy: string;
  options: { id: string; label: string }[];
  value: string;
  visible?: number;
  /** The error under the choices, if any. */
  describedBy?: string;
  onChange: (id: string) => void;
}) {
  // The chosen option always shows as a button, in place of the last likely one if it must.
  let shown = options.slice(0, visible);
  const chosen = options.find((o) => o.id === value);
  if (chosen && !shown.includes(chosen)) shown = [...shown.slice(0, visible - 1), chosen];
  const rest = options.filter((o) => !shown.includes(o));
  return (
    <div id={id} role="group" aria-labelledby={labelledBy} aria-describedby={describedBy} tabIndex={-1} className="flex flex-wrap gap-1.5 outline-none">
      {shown.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
          className={cx(
            "inline-flex min-h-11 max-w-full items-center truncate rounded-full border px-3 text-sm sm:min-h-7",
            o.id === value ? "border-pen bg-pen-wash font-semibold text-pen" : "border-rule-2 text-ink-2 hover:border-ink-3 hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
      {rest.length > 0 && (
        <select aria-label="More choices" className="select h-11 w-auto min-w-24 rounded-full sm:h-7" value="" onChange={(e) => e.target.value && onChange(e.target.value)}>
          <option value="">More…</option>
          {rest.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function FieldLabel({ id, htmlFor, children, guessed, hint }: { id?: string; htmlFor?: string; children: string; guessed: boolean; hint: string }) {
  const Tag = htmlFor ? "label" : "span";
  return (
    <span className="mb-1 flex flex-wrap items-baseline gap-x-2">
      <Tag id={id} htmlFor={htmlFor} className={cx("field-label mb-0", guessed && "text-pen")}>
        {children}
      </Tag>
      {guessed && <span className="text-xs text-ink-3">{hint}</span>}
    </span>
  );
}

function DraftFields({
  uid,
  item,
  errors,
  removable,
  onChange,
  onKind,
  onRemove,
}: {
  uid: string;
  item: Item;
  errors: TransactionDraftErrors;
  removable: boolean;
  onChange: (patch: Partial<TransactionDraft>, looked: ProposalField[]) => void;
  onKind: (kind: TransactionKind) => void;
  onRemove: () => void;
}) {
  const ws = useWorkspace();
  const { draft, guessed } = item;
  const choices = draftChoices(ws, draft);
  const account = (id: string) => ({ id, label: ws.ledgerAccountName(id) });
  const isGuessed = (f: ProposalField) => guessed.includes(f);
  const err = (k: keyof TransactionDraftErrors) =>
    errors[k] && (
      <p id={`${uid}-${ERROR_FIELDS[k]}-err`} className="mt-1 text-xs text-red">
        {errors[k]}
      </p>
    );
  const described = (k: keyof TransactionDraftErrors) => (errors[k] ? `${uid}-${ERROR_FIELDS[k]}-err` : undefined);

  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">
        {draft.description || KIND_LABELS[draft.kind]} {draft.amount && formatMoney(draftAmount(draft) || 0)}
      </legend>
      <div className="flex items-center gap-2">
        <div className="seg" role="group" aria-label="Transaction type">
          {(["expense", "income", "transfer"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={draft.kind === k} onClick={() => draft.kind !== k && onKind(k)}>
              {KIND_LABELS[k]}
            </button>
          ))}
        </div>
        {removable && (
          <button type="button" className="btn btn-ghost btn-icon ml-auto size-11 text-ink-3 sm:size-7" aria-label="Leave this one out" title="Leave this one out" onClick={onRemove}>
            <X size={15} aria-hidden />
          </button>
        )}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-3">
        <div>
          <label className="field-label" htmlFor={`${uid}-amount`}>
            Amount (₹)
          </label>
          <input
            id={`${uid}-amount`}
            className="input num h-11 text-lg font-semibold sm:h-9"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={draft.amount}
            onChange={(e) => onChange({ amount: e.target.value.replace(/[^\d.,]/g, "") }, [])}
            aria-invalid={Boolean(errors.amount)}
            aria-describedby={described("amount")}
          />
          {err("amount")}
        </div>
        <div>
          <FieldLabel htmlFor={`${uid}-date`} guessed={isGuessed("date")} hint="Check the date">
            Date
          </FieldLabel>
          <input
            id={`${uid}-date`}
            type="date"
            className="input num h-11 sm:h-9"
            value={draft.date}
            min={ws.ledgerStart}
            max={ws.today}
            onChange={(e) => onChange({ date: e.target.value }, ["date"])}
            aria-invalid={Boolean(errors.date)}
            aria-describedby={described("date")}
          />
          {err("date")}
        </div>

        <div className="col-span-2">
          <FieldLabel htmlFor={`${uid}-description`} guessed={isGuessed("description")} hint="Named after the category">
            {draft.kind === "income" ? "From" : draft.kind === "transfer" ? "Description (optional)" : "Paid to"}
          </FieldLabel>
          <input
            id={`${uid}-description`}
            className="input h-11 sm:h-9"
            value={draft.description}
            onChange={(e) => onChange({ description: e.target.value }, ["description"])}
            aria-invalid={Boolean(errors.description)}
            aria-describedby={described("description")}
          />
          {err("description")}
        </div>

        {draft.kind !== "transfer" && (
          <div className="col-span-2">
            <FieldLabel id={`${uid}-category-label`} guessed={isGuessed("category")} hint="Best match. Tap another to change it.">
              {isGuessed("category") ? "Which category?" : "Category"}
            </FieldLabel>
            <Choices
              id={`${uid}-category`}
              labelledBy={`${uid}-category-label`}
              options={choices.categoryIds.map((id) => ({ id, label: ws.getCategory(id).name }))}
              value={draft.categoryId}
              describedBy={described("category")}
              onChange={(categoryId) => onChange({ categoryId }, ["category"])}
            />
            {err("category")}
          </div>
        )}

        <div className="col-span-2">
          <FieldLabel id={`${uid}-account-label`} guessed={isGuessed("account")} hint="You didn’t say, so it’s your usual one.">
            {isGuessed("account")
              ? draft.kind === "income"
                ? "Which account did it go into?"
                : "Which account did it come from?"
              : draft.kind === "income"
                ? "Into"
                : "From"}
          </FieldLabel>
          <Choices
            id={`${uid}-account`}
            labelledBy={`${uid}-account-label`}
            options={choices.accountIds.map(account)}
            value={draft.accountId}
            visible={5}
            describedBy={described("account")}
            onChange={(accountId) =>
              onChange(
                {
                  accountId,
                  // Cash comes out of a cash account; a card pays by card.
                  ...(ws.getAccount(accountId)?.kind === "cash" ? { method: "Cash" as const } : ws.getCard(accountId) ? { method: "Card" as const } : draft.method === "Cash" || draft.method === "Card" ? { method: "UPI" as const } : {}),
                  ...(draft.toAccountId === accountId ? { toAccountId: "" } : {}),
                },
                ["account"],
              )
            }
          />
          {err("account")}
        </div>

        {draft.kind === "transfer" && (
          <div className="col-span-2">
            <FieldLabel id={`${uid}-toAccount-label`} guessed={isGuessed("toAccount")} hint="You didn’t say, so it’s where you usually send money.">
              {isGuessed("toAccount") ? "Where did it go?" : "To"}
            </FieldLabel>
            <Choices
              id={`${uid}-toAccount`}
              labelledBy={`${uid}-toAccount-label`}
              options={choices.toAccountIds.map(account)}
              value={draft.toAccountId}
              visible={5}
              describedBy={described("toAccount")}
              onChange={(toAccountId) => onChange({ toAccountId }, ["toAccount"])}
            />
            {err("toAccount")}
          </div>
        )}

        <div>
          <label className="field-label" htmlFor={`${uid}-method`}>
            Paid by
          </label>
          <select id={`${uid}-method`} className="select h-11 sm:h-9" value={draft.method} onChange={(e) => onChange({ method: e.target.value as PaymentMethod }, [])}>
            {DRAFT_METHODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </div>
        {draft.note && (
          <div className="col-span-2">
            <label className="field-label" htmlFor={`${uid}-note`}>
              Note
            </label>
            <input id={`${uid}-note`} className="input h-11 sm:h-9" value={draft.note} onChange={(e) => onChange({ note: e.target.value }, [])} />
          </div>
        )}
      </div>
    </fieldset>
  );
}

/**
 * The transactions the assistant heard, as a form to confirm. Everything the
 * user didn't say is already filled in from their habits and flagged, so the
 * usual case is one press of Add (or Enter). Saving sends the ordinary
 * `transactions.create` command for each, with Undo in the toast (Article 12).
 */
export function ProposalForm({
  proposal,
  onDone,
  formId,
  focusOnOpen = true,
}: {
  proposal: TransactionProposal;
  onDone: (outcome: ProposalOutcome) => void;
  /** So a parent can submit the form, for example on Enter. */
  formId?: string;
  /** Focus the first field that needs typing, such as a missing amount. */
  focusOnOpen?: boolean;
}) {
  const ws = useWorkspace();
  const { addTxn, deleteTxn } = useLedger();
  const { toast } = useUI();
  const uid = useId();
  const ready = useCanAddTransaction();
  const [items, setItems] = useState<Item[]>(() => proposal.transactions.map((p, key) => ({ key, ...resolveProposedTransaction(ws, p) })));
  const [checked, setChecked] = useState(false);
  const errorsOf = (item: Item) => validateTransactionDraft(item.draft, { asOf: ws.today, ledgerStart: ws.ledgerStart });
  const fieldId = (item: Item, field: string) => `${uid}-${item.key}-${field}`;

  useEffect(() => {
    if (!focusOnOpen) return;
    const missing = items.find((i) => !i.draft.amount);
    if (missing) document.getElementById(fieldId(missing, "amount"))?.focus();
    // Only when the form opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!ready) {
    return (
      <div className="rounded-md border border-rule-2 bg-paper-2 p-4">
        <p className="text-sm font-semibold text-ink">Nothing to add it to yet</p>
        <TransactionPrerequisites onClose={() => onDone({ status: "dismissed" })} closeLabel="Not now" />
      </div>
    );
  }

  function update(key: number, patch: Partial<TransactionDraft>, looked: ProposalField[]) {
    setItems((list) =>
      list.map((i) => (i.key === key ? { ...i, draft: { ...i.draft, ...patch }, guessed: i.guessed.filter((f) => !looked.includes(f)) } : i)),
    );
  }

  /** Another kind needs other choices: fill them in again from what the user has entered, the way the proposal was. */
  function changeKind(key: number, kind: TransactionKind) {
    setItems((list) =>
      list.map((i) => {
        if (i.key !== key) return i;
        const { draft } = i;
        const amount = draftAmount(draft);
        return {
          key,
          ...resolveProposedTransaction(ws, {
            kind,
            amount: Number.isFinite(amount) ? amount : 0,
            date: draft.date,
            description: draft.description,
            accountId: draft.accountId,
            method: draft.method,
            note: draft.note,
          }),
        };
      }),
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!items.length) return onDone({ status: "dismissed" });
    setChecked(true);
    const invalid = items.find((i) => Object.keys(errorsOf(i)).length);
    if (invalid) {
      const field = Object.keys(errorsOf(invalid))[0] as keyof TransactionDraftErrors;
      document.getElementById(fieldId(invalid, ERROR_FIELDS[field]))?.focus();
      return;
    }
    const saved = items.map((i) => addTxn(ws.planTransaction(i.draft)));
    const first = saved[0];
    toast({
      message: saved.length === 1 ? `Added ${formatMoney(first.amount, { sign: "always" })} · ${first.description}` : `Added ${saved.length} transactions`,
      tone: "success",
      action: { label: "Undo", run: () => saved.forEach((t) => deleteTxn(t.id)) },
    });
    onDone({
      status: "saved",
      transactions: saved.map((t) => ({ id: t.id, date: t.date, description: t.description, amount: t.amount, accountId: t.accountId, categoryId: t.categoryId })),
    });
  }

  const total = items.reduce((sum, i) => sum + (draftAmount(i.draft) || 0), 0);
  const label = items.length === 1 ? `Add ${formatMoney(total, { decimals: total % 1 ? 2 : 0 })}` : `Add ${items.length} transactions`;

  return (
    <form id={formId} onSubmit={submit} noValidate className="space-y-4">
      {items.map((item, index) => (
        <div key={item.key} className={cx(index > 0 && "border-t border-rule pt-4")}>
          <DraftFields
            uid={`${uid}-${item.key}`}
            item={item}
            errors={checked ? errorsOf(item) : {}}
            removable={items.length > 1}
            onChange={(patch, looked) => update(item.key, patch, looked)}
            onKind={(kind) => changeKind(item.key, kind)}
            onRemove={() => setItems((list) => list.filter((i) => i.key !== item.key))}
          />
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 border-t border-rule pt-3">
        <button type="submit" className="btn btn-primary min-h-11 px-4 sm:min-h-0">
          {label}
        </button>
        <button type="button" className="btn btn-ghost min-h-11 sm:min-h-0" onClick={() => onDone({ status: "dismissed" })}>
          Discard
        </button>
        <span className="ml-auto hidden items-center gap-1 text-xs text-ink-3 sm:flex" aria-hidden>
          <span className="kbd">Enter</span> to add
        </span>
      </div>
    </form>
  );
}

/** What became of a proposal, once the user answered it. */
export function ProposalReceipt({ outcome }: { outcome: ProposalOutcome }) {
  const { inspect } = useUI();
  if (outcome.status === "dismissed") return <p className="text-sm text-ink-3">Not added.</p>;
  if (outcome.status === "superseded") return <p className="text-sm text-ink-3">Changed by your next message.</p>;
  return (
    <ul className="space-y-1">
      {outcome.transactions.map((t) => (
        <li key={t.id}>
          <button type="button" className="text-left text-sm text-ink-2 hover:text-pen hover:underline" onClick={() => inspect({ kind: "transaction", id: t.id })}>
            Added <span className="num font-semibold text-ink">{formatMoney(t.amount, { sign: "always", decimals: t.amount % 1 ? 2 : 0 })}</span> · {t.description}
          </button>
        </li>
      ))}
    </ul>
  );
}
