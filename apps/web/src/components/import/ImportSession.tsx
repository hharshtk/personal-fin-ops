"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { formatDate } from "@myfinancespace/core/format";
import type { ImportDetail } from "@myfinancespace/core/imports";
import { MissingRecord } from "@/components/ui/MissingRecord";
import { DetailSkeleton } from "@/components/ui/DetailSkeleton";
import { Facts, PageHeader } from "@/components/ui/primitives";
import { cx } from "@/components/ui/cx";
import { useSend, useUI } from "@/components/workspace/state";
import { getImport, ImportApiError } from "./client";
import { ImportCockpit } from "./cockpit/ImportCockpit";

type Load = { state: "loading" } | { state: "ready"; detail: ImportDetail } | { state: "missing" } | { state: "failed"; message: string };

const FORMATS: Record<ImportDetail["format"], string> = { csv: "CSV", xlsx: "Excel", html: "Web page", xml: "Excel XML", ofx: "OFX", json: "JSON", pdf: "PDF", image: "Picture" };

/** One statement import (`/import/<id>`): the import agent at work while it's a draft (`ImportCockpit`), what it added once it's saved. */
export function ImportSession({ id }: { id: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });

  const fetchImport = useCallback(
    () =>
      getImport(id).then(
        (detail): Load => ({ state: "ready", detail }),
        (error: unknown): Load =>
          error instanceof ImportApiError && error.status === 404 ? { state: "missing" } : { state: "failed", message: error instanceof Error ? error.message : "Something went wrong." },
      ),
    [id],
  );
  const read = useCallback(() => fetchImport().then(setLoad), [fetchImport]);

  useEffect(() => {
    let current = true;
    void fetchImport().then((next) => current && setLoad(next));
    return () => {
      current = false;
    };
  }, [fetchImport]);

  if (load.state === "loading") return <DetailSkeleton />;
  if (load.state === "missing") return <MissingRecord what="import" />;
  if (load.state === "failed") {
    return (
      <div className="px-4 py-12 md:px-6" role="alert">
        <p className="text-base font-semibold text-ink">Couldn’t open this import</p>
        <p className="mt-1 text-sm text-ink-3">{load.message}</p>
        <button type="button" className="btn btn-primary mt-4 min-h-11 sm:min-h-0" onClick={() => void read()}>
          Try again
        </button>
      </div>
    );
  }
  const { detail } = load;
  const header = (
    <PageHeader
      title={detail.fileName}
      meta={`${FORMATS[detail.format]} · ${detail.rowCount} row${detail.rowCount === 1 ? "" : "s"} · uploaded ${formatDate(detail.createdAt.slice(0, 10), "d MMM yyyy")}`}
    />
  );
  return (
    <div className="pb-10">
      {header}
      {detail.status === "committed" ? (
        <CommittedImport detail={detail} />
      ) : (
        <ImportCockpit
          detail={detail}
          onImported={(outcome) => setLoad({ state: "ready", detail: { ...detail, status: "committed", committedAt: new Date().toISOString(), transactionCount: outcome.transactions } })}
          onCommittedElsewhere={() => void read()}
        />
      )}
    </div>
  );
}

/* ───────────── A saved import ───────────── */

function CommittedImport({ detail }: { detail: ImportDetail }) {
  const send = useSend();
  const { toast } = useUI();
  const [undone, setUndone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function undo() {
    setBusy(true);
    const ok = await send({ type: "imports.delete", id: detail.id });
    setBusy(false);
    if (!ok) return;
    setUndone(true);
    toast({ message: "Import undone", action: { label: "Restore", run: () => void restore() } });
  }

  async function restore() {
    setBusy(true);
    const ok = await send({ type: "imports.restore", id: detail.id });
    setBusy(false);
    if (ok) setUndone(false);
  }

  return (
    <div className="import-complete mx-4 mt-5 max-w-2xl rounded-md border border-rule-2 bg-paper p-4 md:mx-6">
      <div className="flex items-center gap-2">
        <Check size={18} className={cx(undone ? "text-ink-3" : "import-complete-mark text-green")} aria-hidden />
        <h2 className="text-base font-semibold text-ink">{undone ? "This import was undone" : "Imported"}</h2>
      </div>
      <Facts
        className="mt-3"
        items={[
          ["Transactions added", undone ? "None now" : String(detail.transactionCount ?? 0)],
          ["Imported on", detail.committedAt ? formatDate(detail.committedAt.slice(0, 10), "d MMM yyyy") : "—"],
        ]}
      />
      <p className="mt-3 text-sm text-ink-3">
        {undone
          ? "Its transactions, and the accounts and categories it added that nothing else uses, were removed. Restore brings them back."
          : "Undo removes every transaction this import added, and the accounts and categories it created if nothing else uses them."}
      </p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        {!undone && (
          <Link href="/transactions" className="btn btn-primary min-h-11 sm:min-h-0">
            See transactions
          </Link>
        )}
        {undone ? (
          <button type="button" className="btn min-h-11 sm:min-h-0" disabled={busy} onClick={() => void restore()}>
            Restore import
          </button>
        ) : (
          <button type="button" className="btn min-h-11 sm:min-h-0" disabled={busy} onClick={() => void undo()}>
            Undo import
          </button>
        )}
        <Link href="/import" className="btn btn-ghost min-h-11 sm:min-h-0">
          Import another statement
        </Link>
      </div>
    </div>
  );
}

