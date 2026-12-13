"use client";

import { Check, ChevronDown, MessageCircleQuestion } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { formatDate } from "@myfinancespace/core/format";
import { rowsTotal, type BoardBase, type BoardItem } from "@myfinancespace/core/import-progress";
import type { ImportAnswers, ImportNewAccountOutcome, ImportQuestion } from "@myfinancespace/core/imports";
import { cx } from "@/components/ui/cx";
import { NewAccountCard } from "../NewAccountCard";
import type { Focus } from "./focus";
import { useMoneyFormat, useProcess } from "./hooks";
import type { FormsView, QuestionScope } from "./process";
import { VirtualList } from "./VirtualList";

type Open = (focus: Focus) => void;

/**
 * "Needs your input": the questions the import agent asked (`askUser`) and
 * the accounts it wants added (`createAccount`), each with the rows it is
 * about, what they come to, and a few of them. The rows are the ones the
 * question names (a source or a tag of the file, `mentionsIn`): when it names
 * none, no count is shown rather than a guess. Answers go back to the agent
 * as the tool's output, as they always have.
 */
export function Clarifications({
  importId,
  onAnswer,
  onAccount,
  onOpen,
}: {
  importId: string;
  onAnswer: (toolCallId: string, answers: ImportAnswers) => void;
  onAccount: (toolCallId: string, outcome: ImportNewAccountOutcome) => void;
  onOpen: Open;
}) {
  const forms = useProcess((s) => s.forms);
  const busy = useProcess((s) => s.agent.busy);
  const asked = useProcess((s) => s.board.counts.asked);
  const resolved = useProcess((s) => s.resolvedByYou);
  const base = useProcess((s) => s.base);
  const open = (forms.questions?.input.questions.length ?? 0) + forms.accounts.length;

  if (!open) {
    if (!busy || !forms.answered) return null;
    return <Applying answered={forms.answered} resolved={resolved} />;
  }

  return (
    <section aria-labelledby="clarify-title" className="anim-pop rounded-md border border-amber/50 bg-amber-wash/40">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber/30 px-3 py-2 md:px-4">
        <MessageCircleQuestion size={16} className="text-amber" aria-hidden />
        <h2 id="clarify-title" className="text-sm font-semibold text-ink">
          Needs your input
        </h2>
        <span className="text-xs text-ink-2">
          {open} {open === 1 ? "item" : "items"}
          {asked > 0 && ` · ${asked.toLocaleString("en-IN")} transaction${asked === 1 ? "" : "s"} waiting on you`}
        </span>
        <span className="ml-auto text-2xs text-ink-3">The import carries on once you answer.</span>
      </div>
      <div className="space-y-3 p-3 md:p-4">
        {forms.questions && <QuestionsForm key={forms.questions.toolCallId} form={forms.questions} base={base} onAnswer={onAnswer} onOpen={onOpen} />}
        {forms.accounts.length > 0 && (
          <div className="grid gap-3 lg:grid-cols-2">
            {forms.accounts.map((a) => (
              <NewAccountCard key={a.toolCallId} importId={importId} account={a.input} onOutcome={(outcome) => onAccount(a.toolCallId, outcome)}>
                <Impact rows={a.rows} base={base} onOpen={onOpen} />
              </NewAccountCard>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/* ───────────── Questions ───────────── */

function QuestionsForm({ form, base, onAnswer, onOpen }: { form: NonNullable<FormsView["questions"]>; base: BoardBase; onAnswer: (toolCallId: string, answers: ImportAnswers) => void; onOpen: Open }) {
  const questions = form.input.questions;
  const [choices, setChoices] = useState<Record<string, string[]>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const [sent, setSent] = useState(false);
  const formId = useId();

  const answered = (q: ImportQuestion) => (choices[q.id]?.length ?? 0) > 0 || Boolean(texts[q.id]?.trim());
  const missing = questions.filter((q) => !answered(q));

  function choose(q: ImportQuestion, option: string) {
    setChoices((current) => {
      const now = current[q.id] ?? [];
      if (!q.multiple) return { ...current, [q.id]: now[0] === option ? [] : [option] };
      return { ...current, [q.id]: now.includes(option) ? now.filter((o) => o !== option) : [...now, option] };
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (sent) return;
    setTried(true);
    if (missing.length) {
      document.getElementById(`${formId}-${missing[0].id}`)?.focus();
      return;
    }
    setSent(true);
    onAnswer(form.toolCallId, {
      status: "answered",
      answers: questions.map((q) => ({ id: q.id, choices: choices[q.id] ?? [], ...(texts[q.id]?.trim() && { text: texts[q.id].trim() }) })),
    });
  }

  return (
    <form onSubmit={submit} aria-label="Questions about this statement" className="space-y-3">
      <div className={cx("grid gap-3", questions.length > 1 && "lg:grid-cols-2")}>
        {questions.map((q, n) => {
          const options = q.options ?? [];
          const takesText = !options.length || Boolean(q.allowText);
          const labelId = `${formId}-${q.id}-label`;
          const invalid = tried && !answered(q);
          const scope = form.scopes.find((s) => s.id === q.id);
          return (
            <fieldset key={q.id} className="min-w-0 rounded-md border border-rule-2 bg-paper p-3" aria-describedby={invalid ? `${formId}-${q.id}-error` : undefined}>
              <legend id={labelId} className="float-left w-full text-base font-semibold text-ink">
                {questions.length > 1 && <span className="mr-1.5 text-ink-3">{n + 1}.</span>}
                {q.question}
              </legend>
              <div className="clear-both">
                {q.detail && <p className="pt-1 text-sm text-ink-3">{q.detail}</p>}
                {scope && <ScopeImpact scope={scope} base={base} onOpen={onOpen} />}
                {options.length > 0 && (
                  <div id={`${formId}-${q.id}`} tabIndex={-1} role="group" aria-labelledby={labelId} className="mt-2.5 flex flex-col gap-1.5 outline-none sm:flex-row sm:flex-wrap">
                    {options.map((o) => {
                      const on = choices[q.id]?.includes(o.id) ?? false;
                      return (
                        <button
                          key={o.id}
                          type="button"
                          aria-pressed={on}
                          disabled={sent}
                          onClick={() => choose(q, o.id)}
                          className={cx(
                            "flex min-h-11 items-start gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors sm:max-w-full",
                            on ? "border-pen bg-pen-wash text-pen" : "border-rule-2 bg-paper text-ink-2 hover:border-ink-3 hover:text-ink",
                          )}
                        >
                          <span aria-hidden className={cx("mt-0.5 grid size-4 shrink-0 place-items-center border", q.multiple ? "rounded-[3px]" : "rounded-full", on ? "border-pen bg-pen text-paper" : "border-rule-2")}>
                            {on && <Check size={11} strokeWidth={3} className="anim-pop" />}
                          </span>
                          <span className="min-w-0">
                            <span className={cx("block", on && "font-semibold")}>{o.label}</span>
                            {o.detail && <span className="mt-0.5 block text-xs text-ink-3">{o.detail}</span>}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {takesText && (
                  <textarea
                    id={options.length ? undefined : `${formId}-${q.id}`}
                    aria-labelledby={labelId}
                    aria-invalid={invalid || undefined}
                    disabled={sent}
                    className="input mt-2.5 min-h-11 text-base md:text-sm"
                    rows={options.length ? 1 : 2}
                    placeholder={options.length ? "Or say it in your own words" : "Your answer"}
                    value={texts[q.id] ?? ""}
                    onChange={(e) => setTexts((t) => ({ ...t, [q.id]: e.target.value }))}
                  />
                )}
                {invalid && (
                  <p id={`${formId}-${q.id}-error`} className="mt-1.5 text-sm text-red" role="alert">
                    Answer this one too.
                  </p>
                )}
              </div>
            </fieldset>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary min-h-11 sm:min-h-0" disabled={sent}>
          {sent ? "Sent" : `Send ${questions.length > 1 ? "answers" : "answer"}`}
        </button>
        <span className="text-xs text-ink-3" role="status">
          {sent ? (
            "Sent to the agent."
          ) : questions.length > 1 && missing.length < questions.length ? (
            `${questions.length - missing.length} of ${questions.length} answered.`
          ) : (
            <>
              Or{" "}
              <button type="button" className="text-pen hover:underline" onClick={() => document.getElementById("import-agent-message")?.focus()}>
                answer in your own words
              </button>
              .
            </>
          )}
        </span>
      </div>
    </form>
  );
}

/** The rows a question names, what they come to, and the terms that matched. */
function ScopeImpact({ scope, base, onOpen }: { scope: QuestionScope; base: BoardBase; onOpen: Open }) {
  if (!scope.rows.length) return null;
  return (
    <div className="mt-2">
      <p className="flex flex-wrap gap-1 text-2xs text-ink-3">
        About{" "}
        {scope.mentions.map((m) => (
          <span key={m.term} className="rounded-[3px] bg-paper-3 px-1.5 text-ink-2">
            {m.kind === "tag" ? "tag " : ""}
            {m.term}
          </span>
        ))}
      </p>
      <Impact rows={scope.rows} base={base} onOpen={onOpen} />
    </div>
  );
}

/** How many rows, the money they move, three of them, and the rest on request. */
function Impact({ rows, base, onOpen }: { rows: number[]; base: BoardBase; onOpen: Open }) {
  const [expanded, setExpanded] = useState(false);
  const format = useMoneyFormat();
  if (!rows.length) return null;
  const wanted = new Set(rows);
  const items = base.items.filter((i) => wanted.has(i.row));
  const { moneyIn, moneyOut } = rowsTotal(base, rows);
  const shown = expanded ? items : items.slice(0, 3);
  return (
    <div className="mt-2 rounded-sm border border-rule bg-paper-2/60">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-rule px-2.5 py-1.5 text-xs">
        <span className="font-medium text-ink">
          {items.length.toLocaleString("en-IN")} transaction{items.length === 1 ? "" : "s"}
        </span>
        {moneyOut !== 0 && <span className="num text-ink-2">{format(moneyOut)} out</span>}
        {moneyIn !== 0 && <span className="num text-green">{format(moneyIn)} in</span>}
      </p>
      {expanded && items.length > 6 ? (
        <VirtualList items={items} rowHeight={44} itemKey={(i) => i.row} className="h-[16rem]" label="Affected transactions" render={(item) => <ExampleRow item={item} onOpen={onOpen} />} />
      ) : (
        <ul aria-label={expanded ? "Affected transactions" : "Examples"}>
          {shown.map((item) => (
            <li key={item.row} className="h-11">
              <ExampleRow item={item} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      )}
      {items.length > 3 && (
        <button type="button" className="flex min-h-11 w-full items-center justify-center gap-1 border-t border-rule text-xs text-pen hover:bg-paper-2 sm:min-h-8" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show fewer" : `Show all ${items.length.toLocaleString("en-IN")}`}
          <ChevronDown size={12} className={cx("transition-transform", expanded && "rotate-180")} aria-hidden />
        </button>
      )}
    </div>
  );
}

function ExampleRow({ item, onOpen }: { item: BoardItem; onOpen: Open }) {
  const format = useMoneyFormat();
  const amount = item.transaction?.amount ?? item.amount;
  return (
    <button type="button" data-flight-row={item.row} onClick={() => onOpen({ kind: "row", row: item.row })} className="flex h-full w-full items-center gap-2 px-2.5 text-left text-xs hover:bg-paper-3">
      <span className="w-12 shrink-0 text-ink-3">{item.date ? formatDate(item.date, "d MMM") : `row ${item.row + 1}`}</span>
      <span className="min-w-0 flex-1 truncate text-ink">{item.payee || item.description}</span>
      {amount !== undefined && <span className={cx("num shrink-0", amount > 0 ? "text-green" : "text-ink-2")}>{format(amount)}</span>}
    </button>
  );
}

/* ───────────── After answering ───────────── */

function Applying({ answered, resolved }: { answered: NonNullable<FormsView["answered"]>; resolved: number }) {
  return (
    <section aria-label="Your answers" className="anim-fade rounded-md border border-rule-2 bg-paper px-3 py-2.5 md:px-4" role="status">
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink">
        <span className="anim-deciding size-1.5 rounded-full bg-c1" aria-hidden />
        <span className="font-medium">The agent is applying your answers</span>
        {resolved > 0 && <span className="text-xs text-ink-3">{resolved.toLocaleString("en-IN")} rows resolved with your input so far</span>}
      </p>
      <ul className="mt-1.5 space-y-0.5 text-xs">
        {answered.input.questions.map((q) => {
          const a = answered.output.answers.find((x) => x.id === q.id);
          const picked = (q.options ?? []).filter((o) => a?.choices.includes(o.id)).map((o) => o.label);
          const said = [...picked, a?.text ? `“${a.text}”` : ""].filter(Boolean).join(", ");
          return (
            <li key={q.id} className="flex min-w-0 gap-1.5">
              <Check size={12} className="mt-0.5 shrink-0 text-c1" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-ink-3">{q.question}</span>
              <span className="max-w-[50%] truncate font-medium text-ink">{said || "—"}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
