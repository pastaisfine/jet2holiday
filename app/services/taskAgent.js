import { supabase } from "../lib/supabase";
import { getPublicEnv } from "../lib/runtimeEnv";

/**
 * Pulls complete SSE frames out of an arbitrarily chunked byte stream.
 */
export function drainSseEvents(input) {
  const buffer = input.replace(/\r\n/g, "\n");
  const events = [];
  const boundary = buffer.lastIndexOf("\n\n");
  if (boundary === -1) return { events, rest: buffer };

  const complete = buffer.slice(0, boundary);
  const rest = buffer.slice(boundary + 2);

  for (const frame of complete.split("\n\n")) {
    const line = frame.split("\n").find((l) => l.startsWith("data:"));
    if (!line) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      events.push(JSON.parse(payload));
    } catch {
      // Ignore malformed frame; subsequent frames may still contain results.
    }
  }

  return { events, rest };
}

async function consumeTaskAgentStream(res, onUpdate) {
  if (!res.ok) {
    let errMessage = `Task agent returned ${res.status}`;
    try {
      const body = await res.json();
      if (body.error) errMessage = body.error;
    } catch {}
    throw new Error(errMessage);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();

  let buffer = "";
  let finalTasks = [];
  let errorMsg = null;

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;

    buffer += decoder.decode(value, { stream: true });
    const { events, rest } = drainSseEvents(buffer);
    buffer = rest;

    for (const event of events) {
      if (event.type === "log") {
        if (onUpdate) onUpdate(event.message);
      } else if (event.type === "result") {
        finalTasks = Array.isArray(event.tasks) ? event.tasks : [];
      } else if (event.type === "error") {
        errorMsg = event.error;
      }
    }
  }

  if (errorMsg) throw new Error(errorMsg);
  return finalTasks;
}

async function getAuthSessionToken() {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (sessionError || !token) {
    throw new Error("Sign in to ask the task agent.");
  }
  return token;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || "");
      const commaIdx = dataUrl.indexOf(",");
      resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl);
    };
    reader.onerror = () => reject(new Error("Failed to read audio recording."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Parses tasks from a natural-language text message (or optional inline audio blob)
 * via the authenticated `task-agent` Edge Function.
 */
export async function parseTasksFromMessage(
  message,
  tripContext = {},
  onUpdate = null,
  options = {}
) {
  const { taskAgentUrl, supabaseAnonKey } = getPublicEnv();
  if (!taskAgentUrl) throw new Error("No task agent URL configured (VITE_TASK_AGENT_URL)");

  const token = await getAuthSessionToken();

  const body = { message, tripContext };
  if (options?.audioBlob) {
    body.audioBase64 = await blobToBase64(options.audioBlob);
    body.audioMimeType = options.audioBlob.type || "audio/webm";
  } else if (options?.audioBase64) {
    body.audioBase64 = options.audioBase64;
    body.audioMimeType = options.audioMimeType || "audio/webm";
  }

  const res = await fetch(taskAgentUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  return consumeTaskAgentStream(res, onUpdate);
}

/**
 * 1-call voice-to-tasks: sends recorded audio directly to `task-agent`
 * (multipart/form-data when supported or inline base64 JSON) without an
 * intermediate transcription round-trip.
 */
export async function parseTasksFromAudio(audioBlob, tripContext = {}, onUpdate = null) {
  if (!audioBlob) throw new Error("No audio recording provided.");
  return parseTasksFromMessage("", tripContext, onUpdate, { audioBlob });
}
