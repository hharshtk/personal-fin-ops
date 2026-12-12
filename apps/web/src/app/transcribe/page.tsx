import type { Metadata } from "next";
import { TranscribeView } from "@/components/views/Transcribe";

export const instant = false;
export const metadata: Metadata = { title: "Voice transcription" };

export default function Page() {
  return <TranscribeView />;
}
