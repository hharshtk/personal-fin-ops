"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CreditCard, Landmark, Plus, Wallet } from "lucide-react";
import { sourceOpening, type ImportNewAccount, type ImportNewAccountOutcome } from "@myfinancespace/core/imports";
import { useWorkspace } from "@/components/workspace/data";
import { addRecord, newRecordId, useSavedRecord, useUI } from "@/components/workspace/state";
import { getImport } from "./client";

const TYPE_NAMES: Record<ImportNewAccount["type"], string> = {
  savings: "Savings account",
  current: "Current account",
  cash: "Cash",
  wallet: "Wallet",
  card: "Credit card",
};

/**
 * The import agent's `createAccount`: a source in the statement that is none
 * of the user's accounts. The user adds it with the app's own form (the
 * accounts or cards form, filled in from the statement), and the card answers
 * the agent once the server has the account, so the next request finds it
 * and the source goes to it. Or the user leaves the source's rows out. The
 * form starts the account where the statement does (`sourceOpening`), so
 * every row the import adds moves its balance.
 */
export function NewAccountCard({
  importId,
  account,
  onOutcome,
  children,
}: {
  importId: string;
  account: ImportNewAccount;
  onOutcome: (outcome: ImportNewAccountOutcome) => void;
  /** What the account's rows come to, shown under its name. */
  children?: ReactNode;
}) {
  const { inspect } = useUI();
  const { today } = useWorkspace();
  const isCard = account.type === "card";
  const collection = isCard ? "cards" : "accounts";
  const noun = isCard ? "card" : "account";
  // The form saves the record under this id, so the card knows which record to wait for.
  const [id] = useState(newRecordId);
  const [opened, setOpened] = useState(false);
  const [opening, setOpening] = useState(false);
  const saved = useSavedRecord(collection, id);
  const answered = useRef(false);

  useEffect(() => {
    if (!saved || answered.current) return;
    answered.current = true;
    onOutcome({ status: "created", id, name: saved.name });
  }, [saved, id, onOutcome]);

  async function open() {
    if (opening) return;
    setOpening(true);
    // The plan as it stands now: the agent may have changed the layout since the page loaded.
    const start = await getImport(importId).then(
      (fresh) => sourceOpening(fresh.file, fresh.plan, account.label, today),
      () => undefined,
    );
    setOpening(false);
    setOpened(true);
    const filled = { name: account.name, institution: account.institution ?? "", mask: account.mask ?? "", ...(start && { openingBalanceOn: start.on }) };
    inspect(
      addRecord(
        collection,
        isCard
          ? { ...filled, ...(account.network && { network: account.network }) }
          : { ...filled, kind: account.type, ...(start?.balance !== undefined && { openingBalance: String(start.balance) }) },
        id,
      ),
    );
  }

  function skip() {
    if (answered.current) return;
    answered.current = true;
    onOutcome({ status: "skipped" });
  }

  const Icon = isCard ? CreditCard : account.type === "wallet" ? Wallet : Landmark;
  const facts = [TYPE_NAMES[account.type], account.institution, account.mask && `••${account.mask}`].filter(Boolean).join(" · ");

  return (
    <section className="rounded-md border border-rule-2 bg-paper p-3 md:p-4" aria-label={`Add ${account.name}`}>
      <div className="flex items-start gap-2.5">
        <Icon size={18} className="mt-0.5 shrink-0 text-pen" aria-hidden />
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">{account.name} isn’t one of your accounts yet</h3>
          <p className="mt-0.5 text-sm text-ink-2">{facts}</p>
          {account.detail && <p className="mt-1 text-sm text-ink-3">{account.detail}</p>}
        </div>
      </div>
      {children}
      {opened && !saved && (
        <p className="mt-3 text-sm text-ink-2" role="status">
          Check the form, fill in the rest and save it. It starts the {noun} on the statement’s first day; the import carries on as soon as it’s saved.
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-rule pt-3">
        <button type="button" className="btn btn-primary min-h-11 sm:min-h-0" disabled={opening} onClick={() => void open()}>
          <Plus size={14} aria-hidden /> {opened ? "Open the form again" : `Add this ${noun}`}
        </button>
        <button type="button" className="btn btn-ghost min-h-11 sm:min-h-0" onClick={skip}>
          Leave these rows out
        </button>
      </div>
    </section>
  );
}
