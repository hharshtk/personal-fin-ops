import type { AssistantReplyMetadata } from "@myfinancespace/core/assistant";
import { formatUsd } from "@myfinancespace/core/format";
import { transcriptionModel, type Transcription } from "@myfinancespace/core/transcription";
import type { DictationState } from "@/components/chat/useDictation";

/** `next dev` only. Production builds replace this with `false` and drop the panel. */
export const SHOW_DEV_USAGE = process.env.NODE_ENV === "development";

/** One transcribed clip, with the model the user had chosen, which a stand-in may have replaced. */
export interface ClipUsage {
  transcription: Transcription;
  chosenModel: string;
  durationMs: number;
  requestMs: number;
}

const count = (n: number) => n.toLocaleString("en-IN");
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** What the voice step and the reply used: which models, tokens, time and cost. For development, so it's plain on purpose. */
export function DevUsage({ chosenVoiceModel, clip, dictation, reply, answering }: {
  chosenVoiceModel: string;
  clip: ClipUsage | null;
  dictation: DictationState;
  reply: AssistantReplyMetadata | undefined;
  answering: boolean;
}) {
  const voiceModel = clip?.transcription.model ?? transcriptionModel(chosenVoiceModel)?.id ?? chosenVoiceModel;
  const chosen = clip && (transcriptionModel(clip.chosenModel)?.id ?? clip.chosenModel);
  const voice = clip
    ? [
        chosen !== voiceModel && `stood in for ${chosen}`,
        `${seconds(clip.durationMs)} of audio`,
        `${seconds(clip.requestMs)} to transcribe`,
        clip.transcription.languageCodes?.length && `heard ${clip.transcription.languageCodes.join(", ")}`,
        clip.transcription.cost && formatUsd(clip.transcription.cost.amount),
      ]
    : [dictation === "transcribing" ? "transcribing…" : dictation === "idle" ? "waiting for you to speak" : "listening…"];

  const usage = reply?.usage;
  // A reply's model arrives as it starts; its usage once it ends.
  const text =
    usage || reply?.cost
      ? [
          reply?.provider && `via ${reply.provider}`,
          reply?.steps !== undefined && `${reply.steps} ${reply.steps === 1 ? "call" : "calls"}`,
          usage?.inputTokens !== undefined && `${count(usage.inputTokens)} tokens in${usage.cachedInputTokens ? ` (${count(usage.cachedInputTokens)} cached)` : ""}`,
          usage?.outputTokens !== undefined && `${count(usage.outputTokens)} out${usage.reasoningTokens ? ` (${count(usage.reasoningTokens)} reasoning)` : ""}`,
          reply?.durationMs !== undefined && seconds(reply.durationMs),
          reply?.cost && formatUsd(reply.cost.amount),
        ]
      : [answering ? "answering…" : "no reply yet"];

  const total = clip?.transcription.cost && reply?.cost ? Number(clip.transcription.cost.amount) + Number(reply.cost.amount) : undefined;

  return (
    <section aria-label="Development: models and usage" className="mt-3 rounded-md border border-dashed border-rule-2 bg-paper-2 px-3 py-2 text-xs text-ink-3">
      <p className="label mb-1">Dev · models and usage</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className="font-semibold text-ink-2">Voice</dt>
        <dd className="num [overflow-wrap:anywhere]">
          <span className="font-semibold text-ink">{voiceModel}</span> · {voice.filter(Boolean).join(" · ")}
        </dd>
        <dt className="font-semibold text-ink-2">Text</dt>
        <dd className="num [overflow-wrap:anywhere]">
          <span className="font-semibold text-ink">{reply?.model ?? "—"}</span> · {text.filter(Boolean).join(" · ")}
        </dd>
        {total !== undefined && (
          <>
            <dt className="font-semibold text-ink-2">Total</dt>
            <dd className="num">{formatUsd(total.toFixed(10))} for this turn</dd>
          </>
        )}
      </dl>
    </section>
  );
}
