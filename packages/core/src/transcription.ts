import type { PreciseMoney } from "./api";
import type { ISODate } from "./types";

/**
 * Contract for `transcriptions.create`: POST /api/v1/transcriptions.
 *
 * Request: multipart/form-data with a file field, `audio`, and an optional
 * text field, `model` (a `TRANSCRIPTION_MODELS` id, or a replaced id from
 * `REPLACED_TRANSCRIPTION_MODELS`; defaults to `TRANSCRIPTION_DEFAULT_MODEL`).
 * Response 200: `Transcription`. Errors: `ApiErrorBody` whose code is a
 * `TranscriptionErrorCode`.
 *
 * Nothing is stored. The server forwards the clip to the speech model through
 * Vercel AI Gateway and keeps no copy, so the command needs no client-supplied id.
 */

export interface Transcription {
  text: string;
  /** The model that produced the text. When the requested model was busy, this is the one that stood in for it. */
  model: string;
  /** BCP-47 language codes, when reported by the provider. */
  languageCodes?: string[];
  /** What AI Gateway billed for this clip, when it reports it. */
  cost?: PreciseMoney;
  /** @deprecated No longer sent. It was the list-price estimate for Groq's models, which reported no bill; every model now runs on AI Gateway, which reports `cost`. */
  estimatedCost?: PreciseMoney;
}

export interface TranscriptionModel {
  /** Stable id clients store and send: the model's AI Gateway id. */
  id: string;
  name: string;
  /** Who receives the audio. */
  provider: string;
  /** Approximate USD per minute of audio, from list prices and measured bills on 13 Dec 2026. */
  usdPerMinute: string;
  /** The provider removes the model on this date. */
  retiresOn?: ISODate;
}

/**
 * Models that read browser recordings (webm and mp4), run through Vercel AI
 * Gateway on the server's one key, and come from providers that neither
 * train on nor keep the audio. Cheapest first. Removing an id is a breaking
 * change (Article 5), so a retired model's id moves to
 * `REPLACED_TRANSCRIPTION_MODELS` instead.
 *
 * Tried on 13 Dec 2026 with English, Hindi and Hinglish clips recorded as
 * webm. Grok STT was the fastest (under a second) and kept brand names and
 * English words in Latin script ("Swiggy पे 450 रुपये का order"), which the
 * assistant reads best. GPT-4o mini Transcribe misheard brand names
 * ("Zomato" as "टमाटर"), and it and Voxtral wrote rupee amounts as dollars,
 * so Voxtral isn't listed. Microsoft's MAI-Transcribe refuses webm.
 */
export const TRANSCRIPTION_MODELS: readonly TranscriptionModel[] = [
  { id: "spacexai/grok-stt", name: "Grok STT", provider: "xAI", usdPerMinute: "0.00168" },
  { id: "openai/gpt-4o-mini-transcribe", name: "GPT-4o mini Transcribe", provider: "OpenAI", usdPerMinute: "0.0017", retiresOn: "2027-02-26" },
  { id: "openai/gpt-4o-transcribe", name: "GPT-4o Transcribe", provider: "OpenAI", usdPerMinute: "0.0034", retiresOn: "2027-02-26" },
  { id: "google/gemini-transcribe-1", name: "Gemini Transcribe 1", provider: "Google", usdPerMinute: "0.0035" },
  { id: "openai/gpt-transcribe", name: "GPT Transcribe", provider: "OpenAI", usdPerMinute: "0.0045" },
  { id: "google/gemini-3.5-transcribe", name: "Gemini 3.5 Transcribe", provider: "Google", usdPerMinute: "0.0049" },
];

export const TRANSCRIPTION_DEFAULT_MODEL = "spacexai/grok-stt";

/**
 * Ids clients may still have stored or send, for models the server no longer
 * runs, and the model that answers in their place. Groq's Whisper models ran
 * outside AI Gateway until 13 Dec 2026, when every model moved onto it.
 */
export const REPLACED_TRANSCRIPTION_MODELS: Readonly<Record<string, string>> = {
  "groq/whisper-large-v3-turbo": TRANSCRIPTION_DEFAULT_MODEL,
  "groq/whisper-large-v3": TRANSCRIPTION_DEFAULT_MODEL,
};

export const GEMINI_TRANSCRIBE_MODEL = "gemini-transcribe-1";
export const GEMINI_TRANSCRIBE_MODEL_ID = `google/${GEMINI_TRANSCRIBE_MODEL}`;

/** The model `id` names, following a replaced id to the model that now answers for it. */
export const transcriptionModel = (id: string) => {
  const current = REPLACED_TRANSCRIPTION_MODELS[id] ?? id;
  return TRANSCRIPTION_MODELS.find((model) => model.id === current);
};

export const TRANSCRIPTION_AUDIO_FIELD = "audio";
export const TRANSCRIPTION_MODEL_FIELD = "model";

/** Vercel Functions reject request bodies over 4.5 MB, so clips stay under 4 MB. */
export const TRANSCRIPTION_MAX_BYTES = 4_000_000;

/** Clients stop recording here. At speech bitrates this keeps a clip far below the size cap. */
export const TRANSCRIPTION_MAX_SECONDS = 120;

/**
 * Formats the speech model reads. Chrome and Firefox record webm, Safari
 * records mp4, iOS records m4a, and Android records mp4, ogg or webm.
 */
export const TRANSCRIPTION_MEDIA_TYPES: readonly string[] = [
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/flac",
];

export type TranscriptionErrorCode =
  | "invalid_request" // the body isn't multipart/form-data
  | "audio_missing" // no `audio` file, or it is empty
  | "audio_too_large" // over TRANSCRIPTION_MAX_BYTES
  | "audio_unsupported_type" // not one of TRANSCRIPTION_MEDIA_TYPES
  | "model_unsupported" // `model` isn't a TRANSCRIPTION_MODELS id
  | "model_unavailable" // the server can't run that model; no longer sent, since every model runs on AI Gateway
  | "no_speech" // the model found nothing to transcribe
  | "rate_limited" // the model and its stand-in are both at their requests-a-minute limit; retry after a minute
  | "transcription_failed"; // the speech service failed; safe to retry

/**
 * Checks a clip before upload (clients) and again on receipt (server).
 * Returns null when the clip can be sent.
 */
export function validateTranscriptionAudio(audio: { type: string; size: number }): TranscriptionErrorCode | null {
  if (audio.size <= 0) return "audio_missing";
  if (audio.size > TRANSCRIPTION_MAX_BYTES) return "audio_too_large";
  const mediaType = audio.type.split(";")[0].trim().toLowerCase();
  if (!TRANSCRIPTION_MEDIA_TYPES.includes(mediaType)) return "audio_unsupported_type";
  return null;
}
