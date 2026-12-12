"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { countLabel, formatPct, formatUsd } from "@myfinancespace/core/format";
import { GEMINI_TRANSCRIBE_MODEL_ID, TRANSCRIPTION_MAX_SECONDS, transcriptionModel, type Transcription } from "@myfinancespace/core/transcription";
import { wordErrorRate } from "@myfinancespace/core/word-error-rate";
import { dictationMessage, useDictation, type DictationState } from "@/components/chat/useDictation";

/** Models this page can compare. Each sends the audio to a different provider. */
const testModels = [
  { id: GEMINI_TRANSCRIBE_MODEL_ID, name: "Gemini Transcribe 1", destination: "Google Cloud" },
  ...["groq/whisper-large-v3-turbo", "groq/whisper-large-v3"].map((id) => {
    const model = transcriptionModel(id);
    if (!model) throw new Error(`Unknown transcription model ${id}`);
    return { id, name: model.name, destination: model.provider };
  }),
];

const statusLabels: Record<Exclude<DictationState, "transcribing">, string> = {
  idle: "Ready to record",
  starting: "Waiting for microphone access…",
  recording: "Recording",
};

interface Take {
  transcript: Transcription;
  clip: Blob;
  durationMs: number;
  requestMs: number;
}

function clockLabel(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const secondsLabel = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

function RecordingPlayback({ clip }: { clip: Blob }) {
  const playback = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const audio = playback.current;
    if (!audio) return;
    const url = URL.createObjectURL(clip);
    audio.src = url;
    return () => {
      audio.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [clip]);

  return <audio ref={playback} className="min-h-11 w-full" controls aria-labelledby="playback-label" aria-describedby="transcript-text" />;
}

export function TranscribeView() {
  const [take, setTake] = useState<Take | null>(null);
  const [reference, setReference] = useState("");
  const [modelId, setModelId] = useState(testModels[0].id);
  const selected = testModels.find((model) => model.id === modelId) ?? testModels[0];

  const dictation = useDictation((transcript, { clip, durationMs, requestMs }) => {
    setTake({ transcript, clip, durationMs, requestMs });
  });
  const { state, seconds, error } = dictation;
  const recording = state === "recording";
  const busy = state === "starting" || state === "transcribing";
  const accuracy = take && wordErrorRate(reference, take.transcript.text);
  const languages = take?.transcript.languageCodes?.join(", ");
  const takeModel = take && (testModels.find((model) => model.id === take.transcript.model)?.name ?? take.transcript.model);
  const cost = take && (take.transcript.cost ?? take.transcript.estimatedCost);

  return (
    <div className="mx-auto max-w-5xl px-4 py-7 sm:px-6 md:py-10">
      <header className="mb-6 max-w-prose md:mb-8">
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">Voice transcription</h1>
        <p className="mt-2 text-base text-ink-2">Record a clip with Gemini Transcribe 1 or Groq’s Whisper models and check how quickly and accurately each captures your speech.</p>
      </header>

      <div className="grid overflow-hidden rounded-md border border-rule-2 md:grid-cols-5">
        <section aria-labelledby="recording-heading" className="border-b border-rule bg-paper-2 p-5 md:col-span-2 md:border-r md:border-b-0 md:p-6">
          <h2 id="recording-heading" className="section-title">Recorder</h2>
          <div className="my-6">
            <p className="num text-4xl font-semibold tracking-tight text-ink" aria-hidden="true">{clockLabel(state === "idle" ? 0 : seconds)}</p>
            <p className="mt-1 text-sm text-ink-2" role="status">{state === "transcribing" ? `Transcribing with ${selected.name}…` : statusLabels[state]}</p>
          </div>
          <div className="mb-4">
            <label htmlFor="transcription-model" className="mb-1.5 block text-sm font-semibold">Model</label>
            <select
              id="transcription-model"
              className="input block min-h-11 w-full"
              value={modelId}
              disabled={state !== "idle"}
              onChange={(event) => setModelId(event.target.value)}
            >
              {testModels.map((model) => (
                <option key={model.id} value={model.id}>{model.name} ({model.destination})</option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-primary min-h-11 px-4"
              disabled={busy}
              onClick={() => recording ? dictation.stop() : void dictation.start(selected.id)}
            >
              {recording ? <Square size={16} aria-hidden /> : <Mic size={16} aria-hidden />}
              {recording ? "Stop and transcribe" : "Start recording"}
            </button>
            {state !== "idle" && (
              <button type="button" className="btn btn-ghost min-h-11" onClick={dictation.cancel}>Cancel</button>
            )}
          </div>
          {error ? (
            <p className="mt-3 text-sm text-ink" role="alert">
              {error === "model_unavailable" ? `${selected.name} isn’t configured on this server.` : dictationMessage(error)}
            </p>
          ) : (
            <p className="mt-3 text-sm text-ink-2">Record up to {TRANSCRIPTION_MAX_SECONDS / 60} minutes. Your audio is sent to {selected.destination} when the recording stops.</p>
          )}
          {take && (
            <div className="mt-5 border-t border-rule pt-4">
              <p id="playback-label" className="mb-2 text-sm font-semibold">Last recording</p>
              <RecordingPlayback clip={take.clip} />
            </div>
          )}
        </section>

        <section aria-labelledby="transcript-heading" className="flex min-w-0 flex-col p-5 md:col-span-3 md:p-6">
          <h2 id="transcript-heading" className="section-title">Transcript</h2>
          <div className="min-h-24 flex-1 py-4 md:min-h-32" aria-live="polite" aria-busy={state === "transcribing"}>
            {take ? (
              <p id="transcript-text" className="text-lg leading-relaxed wrap-anywhere whitespace-pre-wrap">{take.transcript.text}</p>
            ) : (
              <p className="text-base text-ink-2">Your transcript will appear here after you stop recording.</p>
            )}
          </div>
          {take && (
            <dl className="grid grid-cols-2 gap-3 border-t border-rule pt-4 sm:grid-cols-3">
              <div className="col-span-2 min-w-0 sm:col-span-3">
                <dt className="text-sm text-ink-2">Model</dt>
                <dd className="text-base font-semibold wrap-anywhere">{takeModel}</dd>
              </div>
              <div>
                <dt className="text-sm text-ink-2">Clip length</dt>
                <dd className="num text-xl font-semibold">{secondsLabel(take.durationMs)}</dd>
              </div>
              <div>
                <dt className="text-sm text-ink-2">Time to transcript</dt>
                <dd className="num text-xl font-semibold">{secondsLabel(take.requestMs)}</dd>
              </div>
              {cost && (
                <div>
                  <dt className="text-sm text-ink-2">{take.transcript.cost ? "Cost" : "Estimated cost"}</dt>
                  <dd className="num text-xl font-semibold">{formatUsd(cost.amount)}</dd>
                </div>
              )}
              {languages && (
                <div className="min-w-0">
                  <dt className="text-sm text-ink-2">Detected language</dt>
                  <dd className="text-xl font-semibold wrap-anywhere">{languages}</dd>
                </div>
              )}
            </dl>
          )}
        </section>
      </div>

      <section aria-labelledby="accuracy-heading" className="mt-7 grid items-start gap-4 border-t border-rule pt-5 md:grid-cols-5 md:gap-6">
        <div className="md:col-span-2">
          <h2 id="accuracy-heading" className="section-title">Check accuracy</h2>
          <p id="reference-help" className="mt-1 text-sm text-ink-2">Type what you said to compare it with the transcript. The comparison ignores case and punctuation.</p>
        </div>
        <div className="min-w-0 md:col-span-3">
          <label htmlFor="transcription-reference" className="mb-1.5 block text-sm font-semibold">Reference text (optional)</label>
          <textarea
            id="transcription-reference"
            aria-describedby="reference-help"
            className="input block min-h-24 w-full resize-y"
            rows={3}
            maxLength={4000}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
          {accuracy && (
            <output htmlFor="transcription-reference" className="mt-3 block text-sm text-ink-2">
              <span className="font-semibold text-ink">{formatPct(accuracy.rate * 100)} word error rate</span>
              <span className="ml-2">{countLabel(accuracy.edits, "word edit")} across {countLabel(accuracy.referenceWords, "reference word")}</span>
            </output>
          )}
        </div>
      </section>
    </div>
  );
}
