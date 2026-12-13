const defaultModel = "google/gemini-3.8-flash";
const modelIds = process.argv.slice(2);

if (modelIds.includes("--help")) {
  console.log("Usage: node scripts/check-gateway-models.mjs [model-id ...]");
  console.log(`Sends each language model a one-word prompt through Vercel AI Gateway. Set AI_GATEWAY_API_KEY. Default model: ${defaultModel}.`);
  process.exit(0);
}

const apiKey = process.env.AI_GATEWAY_API_KEY?.trim();
if (!apiKey) {
  console.error("Set AI_GATEWAY_API_KEY to your Vercel AI Gateway key and try again.");
  process.exit(1);
}

for (const model of modelIds.length ? modelIds : [defaultModel]) {
  try {
    const response = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply with exactly OK." }], max_tokens: 256 }),
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`HTTP ${response.status}${result?.error?.message ? ` ${result.error.message}` : ""}`);
    const reply = result?.choices?.[0]?.message?.content?.trim();
    if (!reply) throw new Error(`HTTP ${response.status}, no text returned (${result?.choices?.[0]?.finish_reason ?? "no reason given"})`);
    console.log(`${model} (HTTP ${response.status}): ${reply}`.replaceAll(apiKey, "[redacted]"));
  } catch (error) {
    console.error(`${model}: ${error.message}`.replaceAll(apiKey, "[redacted]"));
    process.exitCode = 1;
  }
}
