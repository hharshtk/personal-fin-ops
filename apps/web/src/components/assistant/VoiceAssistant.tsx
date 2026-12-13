"use client";

import { useChat } from "@ai-sdk/react";
import { Mic, Square, X } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { ProposalOutcome } from "@myfinancespace/core/assistant";
import { dictationMessage, useDictation } from "@/components/chat/useDictation";
import { cx } from "@/components/ui/cx";
import { usePrefs, useUI, type VoiceRequest } from "@/components/workspace/state";
import { DevUsage, SHOW_DEV_USAGE, type ClipUsage } from "./DevUsage";
import { ProposalForm } from "./ProposalForm";
import { enterIsTaken, spaceStartsVoice } from "./keys";
import { assistantTransport, lookupLabels, openProposals, type AssistantMessage, type ProposalPart } from "./messages";

/** Space held longer than this is push-to-talk: letting go sends. A shorter tap listens until the user stops talking. */
const HOLD_MS = 350;
/** Once the user has spoken, this much quiet means they've finished. */
const SILENCE_MS = 1300;
/** Speech must last this long to count, so a click or a cough doesn't. */
const MIN_SPEECH_MS = 250;
/** Nothing heard for this long after the microphone opens: stop listening. */
const NO_SPEECH_MS = 7000;

type Phase = "listening" | "working" | "idle" | "error";

/**
 * Talk to the assistant: "I spent ₹10 on milk today", "what did I spend on
 * food this month?". Opens listening, hears when the user stops, sends what
 * they said to `/api/v1/chat`, and shows the answer, or the transactions it
 * heard as a form to confirm with Enter.
 *
 * Space works throughout: hold it to talk and let go to send, or tap it to
 * start and tap again (or just stop talking) to send. Every step can also be
 * tapped (Article 9): the orb starts and stops listening, and the form has
 * its own buttons. On phones this is a bottom sheet.
 */
export function VoiceAssistant({ request }: { request: VoiceRequest }) {
  const { closeVoice } = useUI();
  const { prefs } = usePrefs();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const orbRef = useRef<HTMLButtonElement>(null);
  const formId = useId();
  /** When Space went down, while it is held. */
  const spaceDown = useRef<number | null>(request.via === "key" ? request.at : null);
  const [holding, setHolding] = useState(request.via === "key");
  const [heard, setHeard] = useState("");
  const [quiet, setQuiet] = useState(false);

  const chat = useChat<AssistantMessage>({ id: `voice-${request.id}`, transport: assistantTransport });
  const { messages, status, error, addToolOutput, sendMessage } = chat;
  const busy = status === "submitted" || status === "streaming";

  /** The last clip's model, timing and cost, for the development panel. */
  const [clip, setClip] = useState<ClipUsage | null>(null);
  const dictation = useDictation((transcription, { durationMs, requestMs }) => {
    setClip({ transcription, chosenModel: prefs.transcriptionModel, durationMs, requestMs });
    void ask(transcription.text);
  });
  const listening = dictation.state === "starting" || dictation.state === "recording";

  async function ask(text: string) {
    setHeard(text);
    // A form still open was answered by speaking again: the model reads this message as a change to it.
    await Promise.all(
      openProposals(chat.messages).map((p) => addToolOutput({ tool: "proposeTransactions", toolCallId: p.toolCallId, output: { status: "superseded" } })),
    );
    void sendMessage({ text });
  }

  function listen() {
    if (busy || dictation.state !== "idle") return;
    setQuiet(false);
    setClip(null);
    chat.clearError();
    void dictation.start(prefs.transcriptionModel);
  }

  function answer(part: ProposalPart, outcome: ProposalOutcome) {
    void addToolOutput({ tool: "proposeTransactions", toolCallId: part.toolCallId, output: outcome });
    closeVoice();
  }

  const openOnMount = useEffectEvent(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    // Focus the sheet, not its first button, so Space talks instead of pressing that button.
    bodyRef.current?.focus({ preventScroll: true });
    listen();
  });
  useEffect(() => {
    openOnMount();
  }, []);

  // Stop the reply streaming in when the sheet closes; nothing will show it.
  const stopReply = useEffectEvent(() => void chat.stop());
  useEffect(() => () => stopReply(), []);

  /** Each frame while recording: move the orb with the voice, and stop once the user has finished speaking. */
  const frame = useEffectEvent((now: number, s: { started: number; last: number; floor: number; smooth: number; spoke: number; quietSince: number }) => {
    const rms = dictation.level();
    const dt = now - s.last;
    s.last = now;
    // The room's noise floor drops at once and rises slowly, so speech stands out from it.
    s.floor = rms < s.floor ? rms : s.floor + (rms - s.floor) * 0.002;
    const speaking = rms > Math.max(0.012, s.floor * 2.5);
    if (speaking) {
      s.spoke += dt;
      s.quietSince = now;
    }
    s.smooth += (Math.min(1, Math.max(0, (rms - s.floor) * 12)) - s.smooth) * 0.25;
    orbRef.current?.style.setProperty("--level", s.smooth.toFixed(3));
    if (spaceDown.current !== null) return true;
    if (s.spoke >= MIN_SPEECH_MS && now - s.quietSince > SILENCE_MS) {
      dictation.stop();
      return false;
    }
    if (s.spoke < MIN_SPEECH_MS && now - s.started > NO_SPEECH_MS) {
      dictation.cancel();
      setQuiet(true);
      return false;
    }
    return true;
  });
  useEffect(() => {
    if (dictation.state !== "recording") {
      orbRef.current?.style.setProperty("--level", "0");
      return;
    }
    const started = performance.now();
    const s = { started, last: started, floor: 0.01, smooth: 0, spoke: 0, quietSince: started };
    let id = requestAnimationFrame(function tick(now) {
      if (frame(now, s)) id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [dictation.state]);

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === " " && spaceStartsVoice(e.target)) {
      e.preventDefault();
      if (e.repeat) return;
      if (dictation.state === "recording") dictation.stop();
      else if (dictation.state === "idle" && !busy) {
        spaceDown.current = performance.now();
        setHolding(true);
        listen();
      }
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !enterIsTaken(e.target)) {
      const form = document.getElementById(formId);
      if (form instanceof HTMLFormElement) {
        e.preventDefault();
        form.requestSubmit();
      }
    }
  });
  const onKeyUp = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== " " || spaceDown.current === null) return;
    const heldFor = performance.now() - spaceDown.current;
    spaceDown.current = null;
    setHolding(false);
    e.preventDefault();
    // Held: letting go sends. Tapped: keep listening until the user stops talking.
    if (heldFor > HOLD_MS) dictation.stop();
  });
  useEffect(() => {
    const down = (e: KeyboardEvent) => onKeyDown(e);
    const up = (e: KeyboardEvent) => onKeyUp(e);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
  }, []);

  const last = messages.at(-1);
  const reply = last?.role === "assistant" ? last : undefined;
  const proposal = reply?.parts.findLast((p): p is ProposalPart => p.type === "tool-proposeTransactions");
  const text = reply?.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n")
    .trim();
  const lookup = busy ? reply?.parts.findLast((p) => p.type in lookupLabels && "state" in p && (p.state === "input-streaming" || p.state === "input-available")) : undefined;
  const failure = dictation.error ? dictationMessage(dictation.error) : error ? "Couldn’t reach the assistant. Check your connection and try again." : null;
  const showForm = proposal?.state === "input-available";

  const phase: Phase = failure ? "error" : listening ? "listening" : dictation.state === "transcribing" || (busy && !showForm) ? "working" : "idle";
  const statusText =
    dictation.state === "starting"
      ? "Starting the microphone…"
      : dictation.state === "recording"
        ? holding
          ? "Listening. Let go of Space to send."
          : "Listening…"
        : dictation.state === "transcribing"
          ? "Got it…"
          : busy && !showForm
            ? lookup
              ? lookupLabels[lookup.type]
              : "Thinking…"
            : failure
              ? failure
              : quiet
                ? "I didn’t hear anything."
                : showForm
                  ? proposal.input.transactions.length > 1
                    ? "Here’s what I’ll add. Check them, then add."
                    : "Here’s what I’ll add. Check it, then add."
                  : text
                    ? ""
                    : "Tell me what you spent or received, or ask about your money.";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="voice-title"
      data-noprint
      onClose={closeVoice}
      onClick={(e) => e.target === e.currentTarget && closeVoice()}
      className={cx(
        "anim-pop fixed inset-x-0 top-auto bottom-0 z-[60] m-0 max-h-[min(44rem,calc(100dvh-1rem))] w-screen max-w-none overflow-y-auto overscroll-contain rounded-t-lg border border-rule-2 bg-paper p-0 text-ink shadow-[var(--shadow-pop)] backdrop:bg-ink/35",
        "md:inset-x-0 md:bottom-[12vh] md:mx-auto md:w-[min(34rem,calc(100vw-2rem))] md:rounded-lg",
      )}
    >
      <div ref={bodyRef} tabIndex={-1} className="px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] outline-none md:px-6">
        <div className="flex items-start gap-3">
          <h2 id="voice-title" className="sr-only">
            Speak to MyFinanceSpace
          </h2>
          <button
            type="button"
            className={cx("voice-orb shrink-0 rounded-full transition-[width,height] duration-200", showForm || text ? "size-12" : "size-20")}
            data-phase={phase}
            ref={orbRef}
            aria-label={dictation.state === "recording" ? "Stop and send" : "Speak"}
            title={dictation.state === "recording" ? "Stop and send (Space)" : "Speak (Space)"}
            disabled={busy || dictation.state === "transcribing" || dictation.state === "starting"}
            onClick={() => (dictation.state === "recording" ? dictation.stop() : listen())}
          >
            <span />
            <span />
            <span className="grid place-items-center text-pen">{dictation.state === "recording" ? <Square size={14} fill="currentColor" aria-hidden /> : <Mic size={18} aria-hidden />}</span>
          </button>
          <div className="min-w-0 flex-1 pt-1">
            <p role="status" aria-live="polite" className={cx("text-base font-semibold", failure ? "text-ink" : "text-ink-2")}>
              {statusText}
            </p>
            {heard && !listening && <p className="mt-1 text-sm text-ink-3 [overflow-wrap:anywhere]">“{heard}”</p>}
            {dictation.state === "recording" && !holding && <p className="mt-1 text-sm text-ink-3">Stops when you do. Tap the circle or Space to send now.</p>}
          </div>
          <button type="button" className="btn btn-ghost btn-icon size-11 shrink-0 text-ink-2 md:size-8" aria-label="Close" title="Close (Esc)" onClick={closeVoice}>
            <X size={18} aria-hidden />
          </button>
        </div>

        {text && !listening && <p className="mt-4 text-lg leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>}

        {showForm && !listening && (
          <div className="mt-4">
            <ProposalForm key={proposal.toolCallId} proposal={proposal.input} formId={formId} onDone={(outcome) => answer(proposal, outcome)} />
          </div>
        )}

        <p className="mt-4 hidden flex-wrap items-center gap-x-3 gap-y-1 border-t border-rule pt-3 text-xs text-ink-3 md:flex" aria-hidden>
          <span>
            <span className="kbd">Space</span> {dictation.state === "recording" ? "send now" : "speak again"}
          </span>
          {showForm && (
            <span>
              <span className="kbd">Enter</span> add
            </span>
          )}
          <span>
            <span className="kbd">Esc</span> close
          </span>
        </p>

        {SHOW_DEV_USAGE && <DevUsage chosenVoiceModel={prefs.transcriptionModel} clip={clip} dictation={dictation.state} reply={reply?.metadata} answering={busy} />}
      </div>
    </dialog>
  );
}
