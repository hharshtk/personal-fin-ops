import "server-only";
import { APICallError, gateway, wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware } from "ai";
import { importModelOf, type ImportModel } from "@myfinancespace/core/import-models";

/**
 * The model a statement import runs on: the agent model the user chose
 * (`importModel`, from IMPORT_MODELS), through the Vercel AI Gateway. The
 * gateway signs in with AI_GATEWAY_API_KEY, or Vercel OIDC when deployed, and
 * bills the app's AI Gateway credit.
 *
 * Every listed model's providers have agreed not to train on prompts, and each
 * call holds the gateway to that (`disallowPromptTraining`): should a provider
 * stop qualifying, the call fails instead of sending the statement there.
 */
export function importModel(id: string | undefined): { model: LanguageModel; info: ImportModel } {
  const info = importModelOf(id);
  return { model: wrapLanguageModel({ model: gateway.languageModel(info.serviceModel), middleware: [noPromptTraining, withoutRequestBodies] }), info };
}

/** What to tell the user when the gateway refuses a model that needs paid credit, which the free tier doesn't reach. */
// Ends "try again." like the chat route's other sentences, which the import page shows as they are.
export const NEEDS_CREDIT = "This AI model needs paid AI Gateway credit, which this app’s account doesn’t have. Choose another model under “AI models”, or add credit, then try again.";

/** The gateway refused the model because the account has no paid credit. */
export function needsCredit(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    if (/free tier users do not have access|insufficient (funds|credit)|payment required/i.test(e.message)) return true;
    const last = (e as { lastError?: unknown }).lastError;
    if (last instanceof Error && /free tier users do not have access|insufficient (funds|credit)|payment required/i.test(last.message)) return true;
  }
  return false;
}

/** Routes each call only to providers that don't train on prompts. */
export const noPromptTraining: LanguageModelMiddleware = {
  specificationVersion: "v4",
  transformParams: async ({ params }) => ({
    ...params,
    providerOptions: { ...params.providerOptions, gateway: { ...params.providerOptions?.gateway, disallowPromptTraining: true } },
  }),
};

/* ───────────── Statements and records stay out of the logs ───────────── */

/**
 * A provider's error carries the request it refused, which holds the user's
 * statement or records, and its response, which can quote them. The SDK logs
 * a failed stream's error whole, so the error is stripped of both before it
 * leaves the model, keeping what the retry needs (status, headers, retryable).
 */
const REMOVED = "[removed: it holds the user's financial records]";

type Streamed = Awaited<ReturnType<NonNullable<LanguageModelMiddleware["wrapStream"]>>>;
type StreamPart = Streamed["stream"] extends ReadableStream<infer P> ? P : never;

function stripped(error: APICallError): APICallError {
  return new APICallError({
    message: error.message,
    url: error.url,
    requestBodyValues: REMOVED,
    statusCode: error.statusCode,
    responseHeaders: error.responseHeaders,
    isRetryable: error.isRetryable,
  });
}

function redacted(error: unknown): unknown {
  if (APICallError.isInstance(error)) return stripped(error);
  if (error instanceof Error && APICallError.isInstance(error.cause)) error.cause = stripped(error.cause);
  return error;
}

export const withoutRequestBodies: LanguageModelMiddleware = {
  specificationVersion: "v4",
  async wrapGenerate({ doGenerate }) {
    try {
      return await doGenerate();
    } catch (error) {
      throw redacted(error);
    }
  },
  async wrapStream({ doStream }) {
    let result: Streamed;
    try {
      result = await doStream();
    } catch (error) {
      throw redacted(error);
    }
    return {
      ...result,
      stream: result.stream.pipeThrough(
        new TransformStream<StreamPart, StreamPart>({
          transform(part, controller) {
            controller.enqueue(part.type === "error" ? { ...part, error: redacted(part.error) } : part);
          },
        }),
      ),
    };
  },
};
