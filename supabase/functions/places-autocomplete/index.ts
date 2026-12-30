import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  handleCors,
  jsonResponse,
  requireAuth,
} from "../_shared/auth.ts";

interface Prediction {
  placeId: string;
  description: string;
  mainText: string;
  secondaryText: string;
  mapImageUrl: string;
  lat: number | null;
  lng: number | null;
}

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const CACHE_MAX_ENTRIES = 500;
const cache = new Map<string, { expiresAt: number; predictions: Prediction[] }>();

function getCached(key: string): Prediction[] | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.predictions;
}

function setCached(key: string, predictions: Prediction[]) {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, predictions });
}

Deno.serve(async (req: Request) => {
  const cors = handleCors(req);
  if (cors) return cors;

  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  const SERP_API_KEY = Deno.env.get("SERP_API_KEY");
  if (!SERP_API_KEY) {
    return jsonResponse({ error: "SERP_API_KEY not configured" }, 500);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const q = typeof body?.q === "string" ? body.q.trim() : "";

    if (!q) {
      return jsonResponse({ error: "Query is required" }, 400);
    }

    const cacheKey = q.toLowerCase();
    const cached = getCached(cacheKey);
    if (cached) {
      return jsonResponse(
        { predictions: cached },
        200,
        { "Cache-Control": "private, max-age=300", "X-Cache": "HIT" },
      );
    }

    const params = new URLSearchParams({
      engine: "google_maps_autocomplete",
      q,
      // SerpApi requires an origin even when the user searches globally.
      ll: "@0,0,3z",
      api_key: SERP_API_KEY,
    });

    const res = await fetch(`https://serpapi.com/search.json?${params}`, {
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      return jsonResponse(
        { error: data.error || "SerpApi error" },
        res.status >= 500 ? 502 : res.status,
      );
    }

    // Never embed STATIC_MAP_KEY or any server API key in client JSON responses.
    const predictions: Prediction[] = (data.suggestions || []).map(
      (suggestion: Record<string, unknown>) => {
        const description = (suggestion.value as string) || "";
        const subtext = (suggestion.subtext as string) || "";
        const placeId = description
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");
        const lat =
          typeof suggestion.latitude === "number" ? suggestion.latitude : null;
        const lng =
          typeof suggestion.longitude === "number" ? suggestion.longitude : null;

        return {
          placeId,
          description,
          mainText: description,
          secondaryText: subtext,
          mapImageUrl: "",
          lat,
          lng,
        };
      },
    );

    setCached(cacheKey, predictions);

    return jsonResponse(
      { predictions },
      200,
      { "Cache-Control": "private, max-age=300", "X-Cache": "MISS" },
    );
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : String(err) },
      502,
    );
  }
});
