import { NoTranscriptGeneratedError, transcribe } from "ai";
import { apiError, requireUser } from "@/server/api";
import {
  TRANSCRIPTION_AUDIO_FIELD,
  TRANSCRIPTION_DEFAULT_MODEL,
  TRANSCRIPTION_MAX_BYTES,
  TRANSCRIPTION_MODEL_FIELD,
  transcriptionModel,
  validateTranscriptionAudio,
  type Transcription,
  type TranscriptionErrorCode,
  type TranscriptionModel,
} from "@myfinancespace/core/transcription";

/** Room for multipart boundaries and headers around the clip itself. */
const FORM_OVERHEAD_BYTES = 16 * 1024;

/**
 * Stands in when the chosen model fails. On AI Gateway's free tier each
 * transcription model takes 5 requests a minute, so a quick run of voice
 * commands can find one busy; a model from another provider usually isn't.
 */
const STAND_INS = [TRANSCRIPTION_DEFAULT_MODEL, "google/gemini-transcribe-1"];

const failures: Record<TranscriptionErrorCode, { status: number; message: string }> = {
  invalid_request: { status: 400, message: `Send multipart/form-data with an "${TRANSCRIPTION_AUDIO_FIELD}" file field.` },
  audio_missing: { status: 400, message: `The "${TRANSCRIPTION_AUDIO_FIELD}" file is missing or empty.` },
  audio_too_large: { status: 413, message: `Audio must be ${TRANSCRIPTION_MAX_BYTES} bytes or smaller.` },
  audio_unsupported_type: { status: 415, message: "Send webm, ogg, mp4, m4a, mp3, wav or flac audio." },
  model_unsupported: { status: 400, message: `"${TRANSCRIPTION_MODEL_FIELD}" must be one of the supported transcription model ids.` },
  model_unavailable: { status: 503, message: "This server isn't set up for that transcription model. Choose another." },
  no_speech: { status: 422, message: "No speech was found in the audio." },
  rate_limited: { status: 429, message: "The speech models are at their limit for this minute. Wait a minute, then try again." },
  transcription_failed: { status: 502, message: "The speech service couldn't transcribe the audio. Try again." },
};

function fail(code: TranscriptionErrorCode) {
  const { status, message } = failures[code];
  return apiError(status, code, message);
}

/** The gateway refused the call for its requests-a-minute limit. */
function rateLimited(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    if ((e as { statusCode?: unknown }).statusCode === 429 || /rate limit/i.test(e.message)) return true;
  }
  return false;
}

/** One clip through AI Gateway, which reports what it billed and, for some models, the language it heard. */
async function run(model: TranscriptionModel, audio: Uint8Array, abortSignal: AbortSignal): Promise<Transcription> {
  // No retries: the gateway asks for a minute's wait on a rate limit, and a stand-in answers sooner.
  const result = await transcribe({ model: model.id, audio, abortSignal, maxRetries: 0 });
  const cost = result.providerMetadata?.gateway?.cost;
  return {
    text: result.text.trim(),
    model: model.id,
    ...(result.language && { languageCodes: [result.language] }),
    ...(typeof cost === "string" && { cost: { amount: cost, currency: "USD" } }),
  };
}

/** Logs the name and message only: SDK errors carry the request body, which is the audio itself. */
function logFailure(model: TranscriptionModel, error: unknown) {
  console.error(`transcriptions.create failed (${model.id}):`, error instanceof Error ? `${error.name}: ${error.message}` : error);
}

/** transcriptions.create. Signed-in users only, because every call spends AI Gateway credit. */
export async function POST(request: Request) {
  const user = await requireUser(request);
  if (user instanceof Response) return user;
  if (Number(request.headers.get("content-length")) > TRANSCRIPTION_MAX_BYTES + FORM_OVERHEAD_BYTES) {
    return fail("audio_too_large");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("invalid_request");
  }

  const audio = form.get(TRANSCRIPTION_AUDIO_FIELD);
  if (!(audio instanceof Blob)) return fail("audio_missing");
  const invalid = validateTranscriptionAudio(audio);
  if (invalid) return fail(invalid);

  const requested = form.get(TRANSCRIPTION_MODEL_FIELD);
  const model = transcriptionModel(typeof requested === "string" && requested ? requested : TRANSCRIPTION_DEFAULT_MODEL);
  if (!model) return fail("model_unsupported");
  const standIn = transcriptionModel(STAND_INS.find((id) => id !== model.id)!)!;

  const bytes = new Uint8Array(await audio.arrayBuffer());
  let current = model;
  let result: Transcription;
  try {
    try {
      result = await run(model, bytes, request.signal);
    } catch (error) {
      if (NoTranscriptGeneratedError.isInstance(error) || request.signal.aborted) throw error;
      logFailure(model, error);
      current = standIn;
      result = await run(standIn, bytes, request.signal);
    }
  } catch (error) {
    if (NoTranscriptGeneratedError.isInstance(error)) return fail("no_speech");
    logFailure(current, error);
    return fail(rateLimited(error) ? "rate_limited" : "transcription_failed");
  }

  if (!result.text) return fail("no_speech");
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
