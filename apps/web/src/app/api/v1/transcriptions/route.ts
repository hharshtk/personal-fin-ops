import { groq } from "@ai-sdk/groq";
import { NoTranscriptGeneratedError, transcribe } from "ai";
import { apiError, requireUser } from "@/server/api";
import {
  estimateTranscriptionCost,
  GEMINI_TRANSCRIBE_MODEL_ID,
  TRANSCRIPTION_AUDIO_FIELD,
  TRANSCRIPTION_DEFAULT_MODEL,
  TRANSCRIPTION_MAX_BYTES,
  TRANSCRIPTION_MODEL_FIELD,
  TRANSCRIPTION_MODELS,
  transcriptionModel,
  validateTranscriptionAudio,
  type Transcription,
  type TranscriptionErrorCode,
  type TranscriptionModel,
  type TranscriptionService,
} from "@myfinancespace/core/transcription";

/** Room for multipart boundaries and headers around the clip itself. */
const FORM_OVERHEAD_BYTES = 16 * 1024;

/**
 * Whether this server can call each service. AI Gateway authenticates with
 * AI_GATEWAY_API_KEY locally or Vercel OIDC when deployed, so it is assumed
 * available; Groq needs GROQ_API_KEY.
 */
const configured: Record<TranscriptionService, () => boolean> = {
  "ai-gateway": () => true,
  groq: () => Boolean(process.env.GROQ_API_KEY),
};

const failures: Record<TranscriptionErrorCode, { status: number; message: string }> = {
  invalid_request: { status: 400, message: `Send multipart/form-data with an "${TRANSCRIPTION_AUDIO_FIELD}" file field.` },
  audio_missing: { status: 400, message: `The "${TRANSCRIPTION_AUDIO_FIELD}" file is missing or empty.` },
  audio_too_large: { status: 413, message: `Audio must be ${TRANSCRIPTION_MAX_BYTES} bytes or smaller.` },
  audio_unsupported_type: { status: 415, message: "Send webm, ogg, mp4, m4a, mp3, wav or flac audio." },
  model_unsupported: { status: 400, message: `"${TRANSCRIPTION_MODEL_FIELD}" must be one of the supported transcription model ids.` },
  model_unavailable: { status: 503, message: "This server isn't set up for that transcription model. Choose another." },
  no_speech: { status: 422, message: "No speech was found in the audio." },
  transcription_failed: { status: 502, message: "The speech service couldn't transcribe the audio. Try again." },
};

function fail(code: TranscriptionErrorCode) {
  const { status, message } = failures[code];
  return apiError(status, code, message);
}

/** The requested model, or the default when none is named (falling back to the first model this server can run). */
function pickModel(requested: FormDataEntryValue | null): TranscriptionModel | TranscriptionErrorCode {
  if (typeof requested === "string" && requested) {
    const model = transcriptionModel(requested);
    if (!model) return "model_unsupported";
    return configured[model.service]() ? model : "model_unavailable";
  }
  const fallback = [transcriptionModel(TRANSCRIPTION_DEFAULT_MODEL), ...TRANSCRIPTION_MODELS];
  return fallback.find((model) => model && configured[model.service]()) ?? "model_unavailable";
}

async function run(model: TranscriptionModel, audio: Uint8Array, abortSignal: AbortSignal) {
  if (model.service === "groq") {
    // verbose_json returns the clip's duration, which the cost estimate needs.
    const result = await transcribe({
      model: groq.transcription(model.serviceModel),
      audio,
      abortSignal,
      providerOptions: { groq: { responseFormat: "verbose_json" } },
    });
    const estimatedCost = result.durationInSeconds === undefined ? undefined : estimateTranscriptionCost(model, result.durationInSeconds);
    return { text: result.text, ...(estimatedCost && { estimatedCost }) };
  }

  return viaGateway(model.serviceModel, audio, abortSignal);
}

/** A model on the AI Gateway, which reports what it billed and, for some models, the language it heard. */
async function viaGateway(serviceModel: string, audio: Uint8Array, abortSignal: AbortSignal) {
  const result = await transcribe({ model: serviceModel, audio, abortSignal });
  const cost = result.providerMetadata?.gateway?.cost;
  return {
    text: result.text,
    ...(result.language && { languageCodes: [result.language] }),
    ...(typeof cost === "string" && { cost: { amount: cost, currency: "USD" } }),
  };
}

/** transcriptions.create. Signed-in users only, because every call spends AI credit. */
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
  const model = requested === GEMINI_TRANSCRIBE_MODEL_ID ? { id: requested } : pickModel(requested);
  if (typeof model === "string") return fail(model);

  try {
    const bytes = new Uint8Array(await audio.arrayBuffer());
    // Gemini Transcribe, which only the transcription test page offers, is on the AI Gateway too.
    const result: Omit<Transcription, "model"> = "service" in model ? await run(model, bytes, request.signal) : await viaGateway(GEMINI_TRANSCRIBE_MODEL_ID, bytes, request.signal);
    const { text, ...metadata } = result;
    const transcript = text.trim();
    if (!transcript) return fail("no_speech");
    return Response.json(
      { text: transcript, model: model.id, ...metadata } satisfies Transcription,
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (NoTranscriptGeneratedError.isInstance(error)) return fail("no_speech");
    // Log the name and message only: SDK errors carry the request body, which is the audio itself.
    console.error(`transcriptions.create failed (${model.id}):`, error instanceof Error ? `${error.name}: ${error.message}` : error);
    return fail("transcription_failed");
  }
}
