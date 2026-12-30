import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  handleCors,
  jsonResponse,
  requireAuth,
} from "../_shared/auth.ts";
import { callGemini } from "../_shared/gemini.ts";

const ASSEMBLYAI_POLL_INTERVAL_MS = 1_500;
const ASSEMBLYAI_MAX_POLLS = 20; // 30s hard ceiling — never an unbounded loop.

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(""));
}

async function transcribeWithGemini(
  geminiApiKey: string,
  base64Audio: string,
  mimeType: string,
): Promise<string> {
  const res = await callGemini({
    apiKey: geminiApiKey,
    parts: [
      { inline_data: { mime_type: mimeType, data: base64Audio } },
      {
        text: "Transcribe the spoken words in this audio accurately. Return ONLY the plain transcript text with no markdown, timestamps, or commentary.",
      },
    ],
    temperature: 0,
    maxOutputTokens: 2048,
    jsonMode: false,
    validateJson: false,
    timeoutMs: 25_000,
    logPrefix: "[transcribe-audio]",
  });
  return res.text.trim();
}

async function transcribeWithAssemblyAi(
  apiKey: string,
  arrayBuffer: ArrayBuffer,
): Promise<string> {
  // 1. Upload audio to AssemblyAI
  const uploadRes = await fetch("https://api.assemblyai.com/v2/upload", {
    method: "POST",
    headers: {
      Authorization: apiKey,
      "Content-Type": "application/octet-stream",
    },
    signal: AbortSignal.timeout(15_000),
    body: arrayBuffer,
  });

  if (!uploadRes.ok) {
    const errorText = await uploadRes.text().catch(() => "");
    throw new Error(`Upload failed (${uploadRes.status}): ${errorText}`);
  }

  const uploadData = await uploadRes.json();
  const uploadUrl = uploadData.upload_url;

  // 2. Submit transcription job
  const transcriptRes = await fetch("https://api.assemblyai.com/v2/transcript", {
    method: "POST",
    headers: {
      Authorization: apiKey,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ audio_url: uploadUrl }),
  });

  if (!transcriptRes.ok) {
    const errorText = await transcriptRes.text().catch(() => "");
    throw new Error(`Transcription request failed (${transcriptRes.status}): ${errorText}`);
  }

  const transcriptData = await transcriptRes.json();
  const transcriptId = transcriptData.id;
  let status = transcriptData.status;

  // 3. Bounded polling (max 20 iterations / 30s)
  for (let attempt = 0; attempt < ASSEMBLYAI_MAX_POLLS; attempt++) {
    if (status === "completed") {
      return transcriptData.text || "";
    }
    if (status === "error") {
      throw new Error(`Transcription error: ${transcriptData.error}`);
    }

    await new Promise((resolve) => setTimeout(resolve, ASSEMBLYAI_POLL_INTERVAL_MS));

    const pollRes = await fetch(
      `https://api.assemblyai.com/v2/transcript/${transcriptId}`,
      {
        headers: { Authorization: apiKey },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!pollRes.ok) {
      throw new Error(`Transcription poll failed (${pollRes.status})`);
    }
    const pollData = await pollRes.json();
    status = pollData.status;

    if (status === "completed") {
      return pollData.text || "";
    }
    if (status === "error") {
      throw new Error(`Transcription error: ${pollData.error}`);
    }
  }

  throw new Error("Transcription timed out after 30 seconds.");
}

Deno.serve(async (req: Request) => {
  const cors = handleCors(req);
  if (cors) return cors;

  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
  const ASSEMBLYAI_API_KEY = Deno.env.get("ASSEMBLYAI_API_KEY");

  if (!GEMINI_API_KEY && !ASSEMBLYAI_API_KEY) {
    return jsonResponse(
      { error: "Neither GEMINI_API_KEY nor ASSEMBLYAI_API_KEY is configured." },
      500,
    );
  }

  try {
    const contentType = req.headers.get("content-type") || "";
    let arrayBuffer: ArrayBuffer | null = null;
    let base64Audio = "";
    let mimeType = "audio/webm";

    if (contentType.includes("application/json")) {
      const body = await req.json();
      base64Audio = typeof body?.audioBase64 === "string" ? body.audioBase64.trim() : "";
      mimeType =
        typeof body?.audioMimeType === "string" && body.audioMimeType.trim()
          ? body.audioMimeType.trim()
          : "audio/webm";
      if (!base64Audio) {
        return jsonResponse({ error: "No audio provided" }, 400);
      }
    } else {
      const formData = await req.formData();
      const audioFile = formData.get("audio") as File | null;
      if (!audioFile) {
        return jsonResponse({ error: "No audio file provided" }, 400);
      }
      mimeType = audioFile.type || "audio/webm";
      arrayBuffer = await audioFile.arrayBuffer();
      if (arrayBuffer.byteLength === 0) {
        return jsonResponse({ error: "Empty audio file provided" }, 400);
      }
    }

    // Primary fast path: Gemini Flash-Lite multimodal audio transcription (~0.8s).
    if (GEMINI_API_KEY) {
      try {
        const encoded = base64Audio || arrayBufferToBase64(arrayBuffer!);
        const text = await transcribeWithGemini(GEMINI_API_KEY, encoded, mimeType);
        return jsonResponse({ text });
      } catch (geminiErr) {
        console.warn("[transcribe-audio] Gemini transcription failed:", geminiErr);
        if (!ASSEMBLYAI_API_KEY) {
          throw geminiErr;
        }
      }
    }

    // Fallback: AssemblyAI with strict 30s polling ceiling.
    if (!arrayBuffer && base64Audio) {
      const binary = atob(base64Audio);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      arrayBuffer = bytes.buffer;
    }

    const text = await transcribeWithAssemblyAi(ASSEMBLYAI_API_KEY!, arrayBuffer!);
    return jsonResponse({ text });
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : String(error) },
      400,
    );
  }
});
