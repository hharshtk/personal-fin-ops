"use client";

import { FileUp, History, Loader2, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { formatDate } from "@myfinancespace/core/format";
import { importDecisionModelOf, importModelOf } from "@myfinancespace/core/import-models";
import { IMPORT_MAX_BYTES, type ImportSummary } from "@myfinancespace/core/imports";
import { EmptyState, PageHeader, Section, Tag } from "@/components/ui/primitives";
import { cx } from "@/components/ui/cx";
import { newRecordId, usePrefs, useSend, useUI } from "@/components/workspace/state";
import { ACCEPTED_FILES, conversationKey, listImports, uploadStatement } from "./client";
import { DecisionModelPicker, ImportModelPicker } from "./ImportModelPicker";

type Upload = { state: "idle" } | { state: "reading"; name: string; slow: boolean } | { state: "failed"; message: string };

/** Formats that take a model to read, and so take longer. */
const READ_BY_MODEL = /\.(pdf|png|jpe?g|webp|heic)$/i;

/**
 * `/import`: upload a statement, in whatever format the bank or app gave it,
 * and see earlier imports. The upload creates the import (`imports.upload`);
 * its page then runs the import agent.
 */
export function ImportStart() {
  const router = useRouter();
  const send = useSend();
  const { toast } = useUI();
  const { prefs, setPref } = usePrefs();
  const input = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<Upload>({ state: "idle" });
  const [dragging, setDragging] = useState(false);
  const [history, setHistory] = useState<{ items: ImportSummary[]; nextCursor?: string } | "loading" | "failed">("loading");

  const readHistory = useCallback(
    (cursor?: string) =>
      listImports(cursor).then(
        (page) => setHistory((current) => (cursor && typeof current === "object" ? { items: [...current.items, ...page.items], nextCursor: page.nextCursor } : page)),
        () => {
          if (!cursor) setHistory("failed");
        },
      ),
    [],
  );

  useEffect(() => {
    let current = true;
    listImports().then(
      (page) => current && setHistory(page),
      () => current && setHistory("failed"),
    );
    return () => {
      current = false;
    };
  }, []);

  async function start(file: File) {
    if (upload.state === "reading") return;
    if (file.size > IMPORT_MAX_BYTES) {
      setUpload({ state: "failed", message: "That file is larger than 10 MB. Download a shorter period, or split it by month." });
      return;
    }
    const id = newRecordId();
    const slow = READ_BY_MODEL.test(file.name) || file.type.startsWith("image/") || file.type === "application/pdf";
    setUpload({ state: "reading", name: file.name, slow });
    try {
      await uploadStatement(id, file);
      router.push(`/import/${id}`);
    } catch (error) {
      setUpload({ state: "failed", message: error instanceof Error ? error.message : "The file couldn’t be uploaded. Try again." });
    } finally {
      if (input.current) input.current.value = "";
    }
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void start(file);
  }

  async function remove(item: ImportSummary) {
    const ok = await send({ type: "imports.delete", id: item.id });
    if (!ok) return;
    window.sessionStorage.removeItem(conversationKey(item.id));
    setHistory((current) => (typeof current === "object" ? { ...current, items: current.items.filter((i) => i.id !== item.id) } : current));
    toast({
      message: item.status === "committed" ? "Import undone" : "Import discarded",
      action: {
        label: item.status === "committed" ? "Restore" : "Undo",
        run: () => void send({ type: "imports.restore", id: item.id }).then((restored) => restored && void readHistory()),
      },
    });
  }

  const reading = upload.state === "reading";

  return (
    <div className="pb-10">
      <PageHeader title="Import statements" meta="Bank, card and wallet statements, in the format you have" />

      <div className="mt-4 px-4 md:px-6">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={drop}
          className={cx(
            "flex max-w-3xl flex-col items-center rounded-md border-2 border-dashed px-4 py-8 text-center transition-colors md:py-10",
            dragging ? "border-pen bg-pen-wash" : "border-rule-2 bg-paper-2/50",
          )}
        >
          {reading ? <Loader2 size={26} className="animate-spin text-pen" aria-hidden /> : <FileUp size={26} strokeWidth={1.8} className="text-pen" aria-hidden />}
          <p className="mt-3 text-base font-semibold text-ink">{reading ? `Reading ${upload.name}…` : "Drop a statement here"}</p>
          <p className="mt-1 max-w-md text-sm text-ink-3">
            {reading
              ? upload.slow
                ? "PDFs and pictures are read by AI, which can take a minute."
                : "This takes a moment."
              : "Excel, CSV, PDF, a photo of a statement, or the file your bank, card or UPI app exported: Paytm, PhonePe, Google Pay, HDFC, ICICI, SBI and others."}
          </p>
          <input
            ref={input}
            id="statement-file"
            type="file"
            accept={ACCEPTED_FILES}
            className="sr-only"
            disabled={reading}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void start(file);
            }}
          />
          <label
            htmlFor="statement-file"
            aria-disabled={reading || undefined}
            className={cx("btn btn-primary mt-4 min-h-11 w-full cursor-pointer sm:w-auto", reading && "pointer-events-none opacity-45")}
          >
            <Upload size={15} aria-hidden /> Choose a file
          </label>
          <p className="mt-3 text-xs text-ink-3">Up to 10 MB. Nothing is added to your records until you check and confirm it.</p>
        </div>
        {upload.state === "failed" && (
          <p className="mt-3 max-w-3xl text-sm text-red" role="alert">
            {upload.message}
          </p>
        )}
        <p className="mt-4 max-w-3xl text-sm text-ink-3">
          The importer works out the statement’s layout, matches each account in it to yours, and asks you about anything it can’t tell, such as which account “UPI Lite” is.
          To do that, the AI model you choose reads the statement’s layout, some sample rows and its payee names (and the whole file, if it’s a PDF or a picture), and a decision model sorts each payee into one of your categories from its name and a couple of its rows. Emails and long numbers are shortened first.
        </p>
        <details className="mt-3 max-w-3xl">
          <summary className="min-h-11 cursor-pointer py-2.5 text-sm text-ink-2 hover:text-ink">
            AI models: <span className="font-medium text-ink">{importModelOf(prefs.importModel).name}</span>, and <span className="font-medium text-ink">{importDecisionModelOf(prefs.importDecisionModel).name}</span> for payees{" "}
            <span className="text-pen">· Change</span>
          </summary>
          <ImportModelPicker value={prefs.importModel} onChange={(id) => setPref("importModel", id)} />
          <DecisionModelPicker value={prefs.importDecisionModel} onChange={(id) => setPref("importDecisionModel", id)} />
        </details>
      </div>

      <Section title="Your imports" className="mt-6" id="imports">
        {history === "loading" && <p className="px-4 py-3 text-sm text-ink-3 md:px-5">Loading…</p>}
        {history === "failed" && (
          <p className="px-4 py-3 text-sm text-ink-2 md:px-5" role="alert">
            Couldn’t load your imports.{" "}
            <button type="button" className="font-medium text-pen hover:underline" onClick={() => void readHistory()}>
              Try again
            </button>
          </p>
        )}
        {typeof history === "object" && history.items.length === 0 && <EmptyState icon={History} title="No imports yet" body="Statements you import show here, so you can open a draft again or undo an import." />}
        {typeof history === "object" && history.items.length > 0 && (
          <ul className="divide-y divide-rule border-y border-rule">
            {history.items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 md:px-5">
                <Link href={`/import/${item.id}`} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center hover:text-pen">
                  <span className="truncate text-sm font-medium text-ink">{item.fileName}</span>
                  <span className="text-xs text-ink-3">
                    {formatDate(item.createdAt.slice(0, 10), "d MMM yyyy")} · {item.rowCount} rows
                  </span>
                </Link>
                {item.status === "committed" ? <Tag tone="green">{item.transactionCount ?? 0} imported</Tag> : <Tag tone="amber">Draft</Tag>}
                <div className="flex gap-1.5">
                  <Link href={`/import/${item.id}`} className="btn btn-sm min-h-11 sm:min-h-0">
                    {item.status === "committed" ? "Open" : "Continue"}
                  </Link>
                  <button type="button" className="btn btn-ghost btn-sm min-h-11 sm:min-h-0" onClick={() => void remove(item)}>
                    {item.status === "committed" ? "Undo" : "Discard"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {typeof history === "object" && history.nextCursor && (
          <div className="px-4 pt-3 md:px-5">
            <button type="button" className="btn min-h-11 sm:min-h-0" onClick={() => void readHistory(history.nextCursor)}>
              Show older imports
            </button>
          </div>
        )}
      </Section>
    </div>
  );
}
