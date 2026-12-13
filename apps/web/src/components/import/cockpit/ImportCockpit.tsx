"use client";

import { useChat } from "@ai-sdk/react";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isApiErrorBody } from "@myfinancespace/core/api";
import { importDecisionModelOf, importModelOf } from "@myfinancespace/core/import-models";
import { withRowOverride } from "@myfinancespace/core/import-progress";
import type { ImportAnswers, ImportDetail, ImportNewAccountOutcome, ImportProposalOutcome, RowOverride } from "@myfinancespace/core/imports";
import { cx } from "@/components/ui/cx";
import { useCommandChannel, useWorkspace } from "@/components/workspace/data";
import { usePrefs, useSend, useUI } from "@/components/workspace/state";
import { START_MESSAGE, continueAfterForms, conversationKey, getImport, importTransport, openForms, type ImportMessage, type ProposalPart } from "../client";
import { ActivityFeed } from "./ActivityFeed";
import { AgentPanel } from "./AgentPanel";
import { Canvas } from "./Canvas";
import { Clarifications } from "./Clarifications";
import { Completion } from "./Completion";
import { useFocus, writeFocus, type Focus } from "./focus";
import { CockpitProvider, useMoneyFormat } from "./hooks";
import { InspectPanel } from "./InspectPanel";
import { ImportMotion } from "./motion";
import { ImportProcess } from "./process";
import { Telemetry } from "./Telemetry";

function storedConversation(id: string): ImportMessage[] {
  try {
    const raw = window.sessionStorage.getItem(conversationKey(id));
    return raw ? (JSON.parse(raw) as ImportMessage[]) : [];
  } catch {
    return [];
  }
}

/** The chat route's refusal, in words (the transport passes the response body on as the error's message). */
function chatErrorMessage(error: Error): { code?: string; message: string } {
  try {
    const body: unknown = JSON.parse(error.message);
    if (isApiErrorBody(body)) return { code: body.error.code, message: body.error.message };
  } catch {
    // Not a JSON body: the stream's own error, a network failure or a broken stream.
  }
  // The chat route's own sentences end that way; anything else is the browser's or the network's.
  return { message: /try again\.$/i.test(error.message) && error.message.length < 200 ? error.message : "The importer couldn’t reply. Try again." };
}

type Review = { toolCallId: string; detail: ImportDetail } | { toolCallId: string; failed: string };
type OpenProposal = Extract<ProposalPart, { state: "input-available" }>;

/**
 * A draft import (`/import/<id>`), live: the import agent's conversation, as
 * it has always run (the same chat, tools, forms and review), shown as the
 * import in motion rather than as a chat log.
 *
 * - `ImportProcess` holds what really happened: it reads the conversation,
 *   the plan the route streams each time the agent stores it (`data-plan`),
 *   and the user's records.
 * - `ImportMotion` follows it and moves things on screen; nothing it does
 *   reaches the import.
 *
 * Nothing is saved until the user confirms the review.
 */
export function ImportCockpit({
  detail,
  onImported,
  onCommittedElsewhere,
}: {
  detail: ImportDetail;
  onImported: (outcome: Extract<ImportProposalOutcome, { status: "imported" }>) => void;
  onCommittedElsewhere: () => void;
}) {
  const id = detail.id;
  const router = useRouter();
  const send = useSend();
  const { toast, inspector } = useUI();
  const { prefs } = usePrefs();
  const ws = useWorkspace();
  const { records } = useCommandChannel();
  const agentModel = importModelOf(prefs.importModel).name;
  const decisionModel = importDecisionModelOf(prefs.importDecisionModel).name;
  const transport = useMemo(() => importTransport(id), [id]);
  const [initial] = useState(() => storedConversation(id));
  const [overrides, setOverrides] = useState<Record<string, RowOverride>>(() => detail.plan.rows ?? {});
  const [{ process, motion }] = useState(() => {
    const p = new ImportProcess({ detail, records, today: ws.today, overrides: detail.plan.rows ?? {}, agentModel, decisionModel, messages: initial });
    return { process: p, motion: new ImportMotion(p) };
  });

  const { messages, sendMessage, addToolOutput, status, error, regenerate, clearError } = useChat<ImportMessage>({
    id: `import-${id}`,
    messages: initial,
    transport,
    sendAutomaticallyWhen: continueAfterForms,
    // Tokens arrive faster than a screen can show them: draw at most every 50 ms. The stream itself isn't held back.
    throttle: 50,
    // The plan, each time the agent stores it: where every row stands now.
    onData: (part) => {
      if (part.type === "data-plan") process.setPlan(part.data);
    },
  });
  const busy = status === "submitted" || status === "streaming";
  const chatError = error ? chatErrorMessage(error) : undefined;
  const shownError = chatError && chatError.code !== "already_committed" ? chatError.message : undefined;

  /* ───────────── Feeding the process ───────────── */

  useEffect(() => {
    process.setChat(messages, status, shownError);
  }, [process, messages, status, shownError]);
  useEffect(() => {
    process.setRecords(records, ws.today);
  }, [process, records, ws.today]);
  useEffect(() => {
    process.setOverrides(overrides);
  }, [process, overrides]);
  useEffect(() => {
    process.setModels(agentModel, decisionModel);
  }, [process, agentModel, decisionModel]);

  // A stream that broke may have missed plans the agent stored: read the import again.
  useEffect(() => {
    if (status !== "error") return;
    let current = true;
    getImport(id).then(
      (fresh) => current && process.setDetail(fresh),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [status, id, process]);

  /* ───────────── Motion ───────────── */

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => motion.connect(rootRef.current), [motion]);
  const tokenFormat = useMoneyFormat(true);
  useEffect(() => {
    motion.setFormat(tokenFormat);
  }, [motion, tokenFormat]);

  /* ───────────── The conversation, as before ───────────── */

  // A new upload starts the agent once, as soon as the page opens. It's sent once the mount settles: useChat stops its
  // chat when the page unmounts, and React's development double mount would drop a message sent during the first one.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || messages.length || status !== "ready") return;
    const timer = window.setTimeout(() => {
      started.current = true;
      void sendMessage({ text: START_MESSAGE });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [messages.length, status, sendMessage]);

  // The conversation stays in this tab, so a reload doesn't start over.
  useEffect(() => {
    if (busy) return;
    try {
      window.sessionStorage.setItem(conversationKey(id), JSON.stringify(messages));
    } catch {
      // Storage full or off: the plan is on the server either way.
    }
  }, [id, messages, busy]);

  // The review reads the plan as the agent left it, so fetch the import again for each proposal.
  const proposal = messages
    .flatMap((m) => m.parts)
    .findLast((p): p is OpenProposal => p.type === "tool-proposeImport" && p.state === "input-available");
  const proposalId = proposal?.toolCallId;
  const [review, setReview] = useState<Review | null>(null);
  useEffect(() => {
    if (!proposalId || review?.toolCallId === proposalId) return;
    let current = true;
    getImport(id).then(
      (fresh) => {
        if (!current) return;
        process.setDetail(fresh);
        setReview({ toolCallId: proposalId, detail: fresh });
      },
      (e: unknown) => current && setReview({ toolCallId: proposalId, failed: e instanceof Error ? e.message : "Couldn’t load the review." }),
    );
    return () => {
      current = false;
    };
  }, [id, proposalId, review?.toolCallId, process]);

  useEffect(() => {
    if (chatError?.code === "already_committed") onCommittedElsewhere();
  }, [chatError?.code, onCommittedElsewhere]);

  function answerProposal(part: ProposalPart, outcome: ImportProposalOutcome) {
    void addToolOutput({ tool: "proposeImport", toolCallId: part.toolCallId, output: outcome });
    if (outcome.status === "imported") {
      window.sessionStorage.removeItem(conversationKey(id));
      onImported(outcome);
    }
  }

  function answerQuestions(toolCallId: string, output: ImportAnswers) {
    void addToolOutput({ tool: "askUser", toolCallId, output });
  }

  function answerAccount(toolCallId: string, output: ImportNewAccountOutcome) {
    void addToolOutput({ tool: "createAccount", toolCallId, output });
  }

  function submit(text: string) {
    if (!text || busy) return;
    clearError();
    // An open form is answered by writing instead: the agent reads the message as the answer.
    void Promise.all(
      openForms(messages).map((p) =>
        p.type === "tool-askUser"
          ? addToolOutput({ tool: "askUser", toolCallId: p.toolCallId, output: { status: "superseded" } })
          : p.type === "tool-createAccount"
            ? addToolOutput({ tool: "createAccount", toolCallId: p.toolCallId, output: { status: "superseded" } })
            : addToolOutput({ tool: "proposeImport", toolCallId: p.toolCallId, output: { status: "superseded" } }),
      ),
    ).then(() => sendMessage({ text }));
  }

  async function discard() {
    const ok = await send({ type: "imports.delete", id });
    if (!ok) return;
    window.sessionStorage.removeItem(conversationKey(id));
    toast({ message: "Import discarded", action: { label: "Undo", run: () => void send({ type: "imports.restore", id }) } });
    router.push("/import");
  }

  /* ───────────── The page's own state ───────────── */

  const override = useCallback((row: number, change: RowOverride | null) => setOverrides((current) => withRowOverride(current, row, change)), []);
  const focus = useFocus();
  const [back, setBack] = useState<Focus | null>(null);
  const open = useCallback((next: Focus, from?: Focus) => {
    setBack(from ?? null);
    writeFocus(next);
  }, []);
  const close = useCallback(() => {
    setBack(null);
    writeFocus(null);
  }, []);

  const ready = proposal && review?.toolCallId === proposal.toolCallId ? review : undefined;
  const readyId = ready && "detail" in ready ? ready.toolCallId : undefined;
  // Once the review is up, the board folds away under it; the user can open it again.
  const [showBoard, setShowBoard] = useState<string | null>(null);
  const boardOpen = !readyId || showBoard === readyId;
  const completionRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!readyId) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    completionRef.current?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  }, [readyId]);

  return (
    <CockpitProvider process={process} motion={motion}>
      <div ref={rootRef} className="mt-3 space-y-3 px-4 md:px-6">
        <Telemetry />

        <div className="grid gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <AgentPanel onSend={submit} onRetry={() => void regenerate()} error={shownError} />
          <ActivityFeed className="lg:max-h-[19rem]" />
        </div>

        <Clarifications importId={id} onAnswer={answerQuestions} onAccount={answerAccount} onOpen={open} />

        {proposal && (
          <div ref={completionRef} className="scroll-mt-16">
            {!ready ? (
              <p className="rounded-md border border-rule px-3 py-2.5 text-sm text-ink-3" role="status">
                Loading the review…
              </p>
            ) : "failed" in ready ? (
              <p className="rounded-md border border-rule px-3 py-2.5 text-sm text-ink-2" role="alert">
                {ready.failed}{" "}
                <button type="button" className="font-medium text-pen hover:underline" onClick={() => setReview(null)}>
                  Try again
                </button>
              </p>
            ) : (
              <Completion
                key={proposal.toolCallId}
                importId={id}
                detail={ready.detail}
                summary={proposal.input.summary}
                overrides={overrides}
                onOverride={override}
                onOutcome={(outcome) => answerProposal(proposal, outcome)}
                onOpen={open}
              />
            )}
          </div>
        )}

        {readyId && (
          <button
            type="button"
            className="btn btn-ghost btn-sm min-h-11 sm:min-h-0"
            aria-expanded={boardOpen}
            onClick={() => setShowBoard((v) => (v === readyId ? null : readyId))}
          >
            <ChevronDown size={14} className={cx("transition-transform", boardOpen && "rotate-180")} aria-hidden />
            {boardOpen ? "Hide the processing board" : "Show the processing board"}
          </button>
        )}
        {boardOpen && <Canvas onOpen={open} focus={focus} />}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3 text-xs text-ink-3">
          <span>
            Nothing is saved until you confirm the review. {agentModel} reads the statement and {decisionModel} sorts its payees, with emails and long numbers shortened (
            <Link href="/settings#import" className="text-pen hover:underline">
              change models
            </Link>
            ).
          </span>
          <button type="button" className="btn btn-ghost btn-sm min-h-11 sm:min-h-0" onClick={() => void discard()}>
            Discard import
          </button>
        </div>

        {/* Rows in flight between the columns: decoration, drawn by the motion store. */}
        <div data-flight-layer aria-hidden className="pointer-events-none fixed inset-0 z-40 overflow-hidden" />
      </div>

      {focus && !inspector && <InspectPanel focus={focus} back={back} onOpen={open} onClose={close} overrides={overrides} onOverride={override} />}
    </CockpitProvider>
  );
}
