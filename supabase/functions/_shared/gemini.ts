/**
 * Shared Gemini client for Supabase Edge Functions.
 *
 * Single source of truth for model ordering (leading with the fastest,
 * verified-working `gemini-flash-lite-latest`), instant quota-429 skipping,
 * MAX_TOKENS break-to-next-model handling, and structured JSON output.
 */

export const GEMINI_MODELS = [
  "gemini-flash-lite-latest",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-flash-latest",
  "gemini-3.5-flash",
] as const;

const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_PER_MODEL_ATTEMPTS = 2;

export type GeminiPart =
  | { text: string }
  | { inline_data: { mime_type: string; data: string } };

export interface CallGeminiOptions {
  prompt?: string;
  systemInstruction?: string;
  responseSchema?: Record<string, unknown>;
  jsonMode?: boolean;
  parts?: GeminiPart[];
  temperature?: number;
  maxOutputTokens?: number;
  modelList?: readonly string[];
  apiKey?: string;
  timeoutMs?: number;
  /** When true, rejects responses whose text fails JSON.parse and moves to the next model. */
  validateJson?: boolean;
  logPrefix?: string;
}

export interface CallGeminiResult {
  text: string;
  model: string;
  perModel: string[];
  raw: unknown;
}

export class GeminiUnavailableError extends Error {
  readonly perModel: string[];
  readonly lastError: string;
  readonly allOutOfQuota: boolean;

  constructor(
    message: string,
    perModel: string[],
    lastError: string,
    allOutOfQuota: boolean,
  ) {
    super(message);
    this.name = "GeminiUnavailableError";
    this.perModel = perModel;
    this.lastError = lastError;
    this.allOutOfQuota = allOutOfQuota;
  }
}

/** Minified JSON serialization helper for compact LLM prompts. */
export function compactJson(value: unknown): string {
  return JSON.stringify(value);
}

/** Strips optional markdown fences and extracts the outermost JSON object or array. */
export function stripJsonFence(raw: string): string {
  let cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  if (!cleaned.startsWith("{") && !cleaned.startsWith("[")) {
    const objStart = cleaned.indexOf("{");
    const arrStart = cleaned.indexOf("[");
    const start =
      objStart >= 0 && (arrStart < 0 || objStart < arrStart)
        ? objStart
        : arrStart;
    const end =
      start >= 0 && cleaned[start] === "{"
        ? cleaned.lastIndexOf("}")
        : cleaned.lastIndexOf("]");
    if (start >= 0 && end > start) {
      cleaned = cleaned.slice(start, end + 1);
    }
  }
  return cleaned;
}

/**
 * Distinguishes an exhausted per-model quota (instant-skip, never sleep) from
 * ordinary per-minute rate limiting.
 */
export function isQuotaExhausted(status: number, body: string): boolean {
  if (status !== 429) return false;
  const text = body.toLowerCase();
  if (
    text.includes("billing") ||
    text.includes("exceeded your current quota")
  ) {
    return true;
  }
  const recoverable =
    text.includes("rate limit") ||
    text.includes("rate-limit") ||
    text.includes("resets at") ||
    text.includes("per minute") ||
    text.includes("per 100 seconds");
  return !recoverable && text.includes("quota");
}

/**
 * Calls Gemini `generateContent` with model fallback, instant quota-429 skip,
 * MAX_TOKENS break-to-next-model, and optional JSON schema enforcement.
 */
export async function callGemini(
  options: CallGeminiOptions,
): Promise<CallGeminiResult> {
  const apiKey = options.apiKey ?? Deno.env.get("GEMINI_API_KEY") ?? "";
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  const models = options.modelList?.length ? options.modelList : GEMINI_MODELS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const prefix = options.logPrefix ?? "[gemini]";
  const wantsJson = Boolean(options.responseSchema || options.jsonMode);
  const shouldValidateJson = options.validateJson ?? wantsJson;

  const userParts: GeminiPart[] = [];
  if (options.parts && options.parts.length > 0) {
    userParts.push(...options.parts);
  }
  if (options.prompt && options.prompt.length > 0) {
    userParts.push({ text: options.prompt });
  }
  if (userParts.length === 0) {
    throw new Error("callGemini requires either prompt or parts");
  }

  const generationConfig: Record<string, unknown> = {
    temperature: options.temperature ?? 0.3,
    maxOutputTokens: options.maxOutputTokens ?? 4096,
  };
  if (wantsJson) {
    generationConfig.responseMimeType = "application/json";
  }
  if (options.responseSchema) {
    generationConfig.responseSchema = options.responseSchema;
  }

  const requestBody: Record<string, unknown> = {
    contents: [{ role: "user", parts: userParts }],
    generationConfig,
  };
  if (options.systemInstruction) {
    requestBody.system_instruction = {
      parts: [{ text: options.systemInstruction }],
    };
  }

  const serializedBody = JSON.stringify(requestBody);
  const perModel: string[] = [];
  let lastErrorBody = "";

  for (const model of models) {
    let lastStatus = "no attempt";

    for (let attempt = 1; attempt <= DEFAULT_PER_MODEL_ATTEMPTS; attempt++) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(timeoutMs),
            body: serializedBody,
          },
        );

        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          lastErrorBody = errBody;
          console.warn(
            `${prefix} ${model} attempt ${attempt}: ${res.status} ${errBody.slice(0, 180)}`,
          );

          // Instant-skip on quota exhaustion without sleeping.
          if (isQuotaExhausted(res.status, errBody)) {
            lastStatus = `out of quota for this key (${res.status})`;
            break;
          }

          // Permanent unavailability for this key/model.
          if (res.status === 404 || res.status === 403) {
            lastStatus = `unavailable to this key (${res.status})`;
            break;
          }

          // Transient capacity/rate-limit: bounded retry, then next model.
          if (
            res.status === 429 ||
            res.status === 503 ||
            res.status === 500 ||
            res.status === 502 ||
            res.status === 504 ||
            res.status === 408
          ) {
            lastStatus = `overloaded after ${attempt} attempt(s) (${res.status})`;
            if (attempt < DEFAULT_PER_MODEL_ATTEMPTS) {
              await new Promise((r) => setTimeout(r, 1000 * attempt));
              continue;
            }
            break;
          }

          lastStatus = `error ${res.status}`;
          break;
        }

        const data = await res.json();
        const candidate = data?.candidates?.[0];
        const finishReason = candidate?.finishReason;

        // Properly break to the next model on MAX_TOKENS instead of retrying
        // the same model with the same prompt.
        if (finishReason === "MAX_TOKENS") {
          lastStatus = "truncated at the token limit (MAX_TOKENS)";
          console.warn(
            `${prefix} ${model} hit MAX_TOKENS; moving to next model`,
          );
          break;
        }

        const text: string = candidate?.content?.parts?.[0]?.text ?? "";
        if (text.trim().length === 0) {
          lastStatus = "returned an empty response";
          continue;
        }

        if (shouldValidateJson) {
          try {
            JSON.parse(stripJsonFence(text));
          } catch {
            lastStatus = "returned unparseable JSON";
            console.warn(
              `${prefix} ${model} attempt ${attempt}: unparseable JSON (${text.length} chars)`,
            );
            continue;
          }
        }

        perModel.push(`${model}: ok`);
        console.log(`${prefix} Gemini answered via ${model}`);
        return { text, model, perModel, raw: data };
      } catch (err) {
        lastStatus = `exception after ${attempt} attempt(s): ${String(err).slice(0, 80)}`;
        console.warn(`${prefix} ${model} attempt ${attempt} threw:`, err);
      }
    }

    perModel.push(`${model}: ${lastStatus}`);
  }

  const allOutOfQuota =
    perModel.length > 0 &&
    perModel.every((line) => line.includes("out of quota"));
  const message = allOutOfQuota
    ? `Every Gemini model is out of quota for this project key (${perModel.join(" | ")}). Check billing and quota at https://ai.google.dev/gemini-api/quotas.`
    : `Gemini unavailable across ${models.length} models. Per-model: ${perModel.join(" | ")}. Last response: ${lastErrorBody.slice(0, 300)}`;

  throw new GeminiUnavailableError(
    message,
    perModel,
    lastErrorBody,
    allOutOfQuota,
  );
}
