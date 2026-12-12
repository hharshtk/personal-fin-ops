import "server-only";
import { GEMINI_TRANSCRIBE_MODEL, type Transcription } from "@myfinancespace/core/transcription";

const mimeAliases: Record<string, string> = {
  "audio/m4a": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/x-wav": "audio/wav",
};

interface GeminiPart {
  text?: string;
  audioTranscription?: { text?: string; languageCode?: string };
}

export function geminiTranscriptionConfig() {
  const apiKey = process.env.GEMINI_KEY?.trim();
  const project = process.env.GOOGLE_CLOUD_PROJECT?.trim();
  return apiKey && project ? { apiKey, project } : null;
}

export async function transcribeWithGemini(
  audio: Blob,
  { apiKey, project }: NonNullable<ReturnType<typeof geminiTranscriptionConfig>>,
  signal: AbortSignal,
): Promise<Pick<Transcription, "text" | "languageCodes">> {
  const mediaType = audio.type.split(";")[0].trim().toLowerCase();
  const url = `https://aiplatform.us.rep.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/us/publishers/google/models/${GEMINI_TRANSCRIBE_MODEL}:generateContent`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents: [{
        role: "user",
        parts: [{ inlineData: {
          mimeType: mimeAliases[mediaType] ?? mediaType,
          data: Buffer.from(await audio.arrayBuffer()).toString("base64"),
        } }],
      }],
      generationConfig: { audioTranscriptionConfig: { mode: "VERBATIM" } },
    }),
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
  });
  if (!response.ok) throw new Error(`Gemini transcription returned HTTP ${response.status}`);

  const payload: { candidates?: { content?: { parts?: GeminiPart[] } }[] } = await response.json();
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const text = parts.map((part) => part.audioTranscription?.text || part.text || "").filter(Boolean).join(" ");
  const languageCodes = [...new Set(parts.map((part) => part.audioTranscription?.languageCode).filter((code) => typeof code === "string"))];
  return { text, ...(languageCodes.length > 0 && { languageCodes }) };
}
