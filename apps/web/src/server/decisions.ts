import "server-only";
import { APICallError, Experimental_DecisionRefusalError as DecisionRefusalError, experimental_decide as decide, gateway, InvalidResponseDataError, RetryError } from "ai";
import type { ChoiceAnswer, DecisionRequest } from "@myfinancespace/core/import-decisions";
import { importDecisionModelOf, type ImportDecisionModel } from "@myfinancespace/core/import-models";

/**
 * The user's decision model (`importDecisionModel`, from IMPORT_DECISION_MODELS),
 * which files a statement's payees one request at a time, called through the
 * Vercel AI Gateway with the AI SDK's `experimental_decide`. The questions and
 * how an answer files a payee are the core's
 * (`@myfinancespace/core/import-decisions`).
 *
 * The gateway signs in as the import model does (models.ts). For a model whose
 * providers have all agreed not to train on prompts, each call holds the
 * gateway to that. IMPORT_DECISIONS_RPM spaces the requests out (default 300 a
 * minute). When the model refuses for good (no credit, the service down, a
 * rate limit that won't clear within seconds), the import model files the
 * payees left.
 */
export interface DecisionService {
  /** Sends one request; resolves with the answers, keyed by question. */
  decide(request: DecisionRequest, signal?: AbortSignal): Promise<Record<string, ChoiceAnswer | undefined>>;
  /** How many requests to have on their way at once. */
  concurrency: number;
  /** The model that answers. */
  model: ImportDecisionModel;
}

const DEFAULT_RPM = 300;
const CONCURRENCY = 6;
/** Rate limits and overloads are retried, then fail. */
const RETRIES = 3;
/**
 * The longest wait a retry is worth. The gateway caps each decision model's
 * requests a minute (5 on Vercel's free plan): waiting out a minute for every
 * few payees would stall the import, so a longer wait stops the model and the
 * import model files the rest.
 */
const MAX_RETRY_WAIT_MS = 5_000;
const TIMEOUT_MS = 45_000;

/**
 * A refusal. `fatal` means no other payee would fare better (no credit, a bad
 * key, the service down after retries); otherwise only this payee's request
 * failed: the model declined it, or answered with something unreadable.
 */
export class DecisionError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly fatal: boolean,
  ) {
    // The status and the error's name only: a provider's message can quote the request, which holds the user's statement.
    super(`The decision model answered ${status || "without a status"} (${code}).`);
    this.name = "DecisionError";
  }
}

export function decisionService(id: string | undefined): DecisionService {
  const model = importDecisionModelOf(id);
  const rpm = Number(process.env.IMPORT_DECISIONS_RPM);
  const gap = 60_000 / (Number.isFinite(rpm) && rpm > 0 ? rpm : DEFAULT_RPM);
  // Requests start at least `gap` apart, counted from this service, which one chat request makes.
  let nextSlot = 0;
  const pace = (signal?: AbortSignal) => {
    const now = Date.now();
    const slot = Math.max(now, nextSlot);
    nextSlot = slot + gap;
    return sleep(slot - now, signal);
  };

  return {
    model,
    concurrency: CONCURRENCY,
    async decide(request, signal) {
      for (let attempt = 0; ; attempt++) {
        await pace(signal);
        const timeout = AbortSignal.timeout(TIMEOUT_MS);
        try {
          const result = await decide({
            model: gateway.decisionModel(model.id),
            state: request.state,
            questions: request.questions,
            // Retried here instead, so a long rate limit stops the model at once (MAX_RETRY_WAIT_MS).
            maxRetries: 0,
            abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            ...(model.noTraining && { providerOptions: { gateway: { disallowPromptTraining: true } } }),
          });
          const answers: Record<string, ChoiceAnswer | undefined> = {};
          for (const [question, answer] of Object.entries(result.answers)) {
            if (answer.type !== "choice") continue;
            const odds = answer.probabilities as Record<string, number> | undefined;
            answers[question] = { type: "choice", choice: answer.choice, probabilities: odds, confidence: odds?.[answer.choice] ?? providerConfidence(result.providerMetadata, question) };
          }
          return answers;
        } catch (error) {
          if (signal?.aborted) throw error;
          const wait = attempt < RETRIES ? retryWait(error, attempt) : undefined;
          if (wait === undefined) throw refusal(error);
          await sleep(wait, signal);
        }
      }
    },
  };
}

/** A provider's own confidence in its answer to `question`, for a model that gives no odds (`providerMetadata.<provider>.confidence`). */
function providerConfidence(metadata: Record<string, Record<string, unknown>> | undefined, question: string): number | undefined {
  for (const [provider, values] of Object.entries(metadata ?? {})) {
    if (provider === "gateway") continue;
    const confidence = (values?.confidence as Record<string, unknown> | undefined)?.[question];
    if (typeof confidence === "number" && Number.isFinite(confidence)) return confidence;
  }
  return undefined;
}

/**
 * How long to wait before trying a failed request again: the provider's
 * Retry-After, or a backoff. Undefined when trying again won't help, or not
 * soon enough. Gateway errors carry the provider's response as their cause.
 */
function retryWait(error: unknown, attempt: number): number | undefined {
  if ((error as { isRetryable?: unknown })?.isRetryable !== true) return undefined;
  const cause = (error as { cause?: unknown }).cause;
  const headers = APICallError.isInstance(error) ? error.responseHeaders : APICallError.isInstance(cause) ? cause.responseHeaders : undefined;
  const after = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === "retry-after")?.[1];
  const wait = after !== undefined && Number.isFinite(Number(after)) ? Number(after) * 1000 : 1000 * 2 ** attempt;
  return wait <= MAX_RETRY_WAIT_MS ? wait : undefined;
}

function refusal(error: unknown): DecisionError {
  if (DecisionRefusalError.isInstance(error)) return new DecisionError(0, "refused", false);
  if (InvalidResponseDataError.isInstance(error)) return new DecisionError(0, "invalid_answer", false);
  const last = RetryError.isInstance(error) ? error.lastError : error;
  const status = (last as { statusCode?: unknown })?.statusCode;
  const name = last instanceof Error ? last.name : "unknown";
  return new DecisionError(typeof status === "number" ? status : 0, name === "TimeoutError" ? "timeout" : name, true);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return signal?.aborted ? Promise.reject(signal.reason) : Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/**
 * Runs `work` on every item, `limit` at a time, and yields each one as it
 * finishes, with the items still on their way. A failure is yielded, not
 * thrown, so the caller decides whether to go on.
 */
export async function* inParallel<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): AsyncGenerator<{ item: T; result?: R; error?: unknown; running: T[] }> {
  const running = new Map<number, Promise<{ index: number; result?: R; error?: unknown }>>();
  let next = 0;
  const start = () => {
    const index = next++;
    running.set(
      index,
      work(items[index]).then(
        (result) => ({ index, result }),
        (error: unknown) => ({ index, error }),
      ),
    );
  };
  while (next < items.length && running.size < limit) start();
  while (running.size) {
    const done = await Promise.race(running.values());
    running.delete(done.index);
    if (next < items.length) start();
    yield { item: items[done.index], result: done.result, error: done.error, running: [...running.keys()].map((i) => items[i]) };
  }
}
