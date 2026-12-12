const defaultModel = "gemini-3.8-flash";
const modelIds = process.argv.slice(2);

if (modelIds.includes("--help")) {
  console.log("Usage: node scripts/check-google-models.mjs [model-id ...]");
  console.log(`Set GEMINI_KEY to a Vertex AI Express Mode key. Default model: ${defaultModel}.`);
  process.exit(0);
}

const apiKey = process.env.GEMINI_KEY?.trim();
if (!apiKey) {
  console.error("Set GEMINI_KEY to your Vertex AI Express Mode API key and try again.");
  process.exit(1);
}

const models = modelIds.length ? modelIds : [defaultModel];
const requestBody = JSON.stringify({
  contents: [{ role: "user", parts: [{ text: "Reply with exactly OK." }] }],
  generationConfig: { maxOutputTokens: 256 },
});

for (const model of models) {
  try {
    const endpoint = `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: requestBody,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    const result = await response.json().catch(() => null);

    if (!response.ok) {
      const detail = result?.error?.message ?? response.statusText;
      throw new Error(`HTTP ${response.status}${detail ? ` ${detail}` : ""}`);
    }

    const candidate = result?.candidates?.[0];
    const reply = (candidate?.content?.parts ?? [])
      .filter((part) => !part.thought && typeof part.text === "string")
      .map((part) => part.text)
      .join("")
      .trim();

    if (!reply) {
      const reason = candidate?.finishReason ?? result?.promptFeedback?.blockReason;
      throw new Error(`HTTP ${response.status}, no text returned${reason ? ` (${reason})` : ""}`);
    }

    console.log(`${model} (HTTP ${response.status}): ${reply}`.replaceAll(apiKey, "[redacted]"));
  } catch (error) {
    console.error(`${model}: ${error.message}`.replaceAll(apiKey, "[redacted]"));
    process.exitCode = 1;
  }
}
