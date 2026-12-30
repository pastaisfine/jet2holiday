import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  createAdminClient,
  handleCors,
  jsonResponse,
  requireAuth,
  resolveSecretKey,
  type AdminClient,
} from "../_shared/auth.ts";
import {
  callGemini,
  GeminiUnavailableError,
  stripJsonFence,
} from "../_shared/gemini.ts";

// Closed category enum (Q18) — hardcoded category → styleHint mapping.
// styleHint is metadata-only this session; consumed by PlanScreen in a future slice.
const CATEGORY_TO_STYLE: Record<string, string> = {
  food: "foodfirst",
  culture: "balanced",
  nature: "slower",
  shopping: "balanced",
  nightlife: "balanced",
  wellness: "slower",
};
const CATEGORIES = Object.keys(CATEGORY_TO_STYLE);

const PHOTO_BUCKET = "trip-photos";

/**
 * Every way a deck can fail, as a code the client can branch on.
 */
const DECK_FAILURE = {
  /** The place search ran and nothing it found had a usable photo. */
  NO_PHOTO_RESULTS: "no_photo_results",
  /** The model named no usable locations for this destination. */
  NO_LOCATIONS: "no_locations",
  /** Places were found but the database rejected the rows. Our fault. */
  STORAGE_FAULT: "storage_fault",
  /** Gemini or SerpApi was unreachable or refusing us. Not the destination's. */
  PROVIDER_UNAVAILABLE: "provider_unavailable",
  /** Could not claim the deck row, so generation never started. */
  CLAIM_FAILED: "claim_failed",
  /** The client asked for one deck key and this function computed another. */
  DECK_KEY_MISMATCH: "deck_key_mismatch",
  /** Escaped an exception we have no classification for. */
  UNKNOWN: "unknown",
} as const;

type DeckFailureCode = (typeof DECK_FAILURE)[keyof typeof DECK_FAILURE];

/**
 * How many swipe cards a trip of a given length should produce.
 *
 * Mirrored in src/lib/cardTargets.js. The deploy bundles this directory alone,
 * so it cannot import from `src/`; the two must agree byte for byte and
 * src/lib/cardTargets.test.js fails when they drift.
 */
const CARD_TARGETS: Record<number, number> = { 1: 4, 2: 7, 3: 10, 4: 15, 5: 19, 6: 25 };

/** Past the literal table the count grows linearly, four cards per extra day. */
const LONG_TRIP_ANCHOR_DAYS = 6;
const LONG_TRIP_SLOPE = 4;

const CARD_CAP_MULTIPLIER = 1.5;

const DEFAULT_TRIP_DAYS = 3;

function normaliseDays(days: unknown): number {
  if (days == null || days === "") return DEFAULT_TRIP_DAYS;
  const n = Number(days);
  if (!Number.isFinite(n)) return DEFAULT_TRIP_DAYS;
  return Math.max(1, Math.round(n));
}

function cardTargetForDays(days: unknown): number {
  const d = normaliseDays(days);
  if (d <= LONG_TRIP_ANCHOR_DAYS) return CARD_TARGETS[d];
  return CARD_TARGETS[LONG_TRIP_ANCHOR_DAYS] + LONG_TRIP_SLOPE * (d - LONG_TRIP_ANCHOR_DAYS);
}

function cardCapForDays(days: unknown): number {
  return Math.round(cardTargetForDays(days) * CARD_CAP_MULTIPLIER);
}

interface LocationSuggestion {
  name: string;
  category: string;
  estimatedDuration: number | null;
}

interface EnrichedPlace {
  title: string;
  lat: number;
  lng: number;
  placeId: string;
  thumbnail: string;
  rating: number | null;
  reviewCount: number | null;
  address: string;
  fromCache?: boolean;
}

interface PlacesCacheRow {
  normalized_name: string;
  destination: string;
  title: string;
  lat: number;
  lng: number;
  place_id: string | null;
  rating: number | null;
  review_count: number | null;
  address: string | null;
  photo_url: string | null;
}

const SERP_CONCURRENCY = 8;
const GOOGLE_PLACES_CONCURRENCY = 12;
const SERP_TIMEOUT_MS = 12_000;
const GOOGLE_PLACES_TIMEOUT_MS = 8_000;
const SERP_429_BACKOFF_MS = 1_500;

const WALL_CLOCK_BUDGET_MS = Number(Deno.env.get("GENERATE_TRIP_WALL_CLOCK_MS") || 150_000);
const WALL_CLOCK_MARGIN_MS = 10_000;

function enrichmentBudgetMs(requestStartedAt: number): number {
  const elapsed = Date.now() - requestStartedAt;
  return Math.max(5_000, WALL_CLOCK_BUDGET_MS - WALL_CLOCK_MARGIN_MS - elapsed);
}

function normalizeCacheKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Runs `worker` over `items` with at most `limit` in flight. Preserves input
 * order in the returned array, and a worker that throws yields null rather
 * than rejecting the batch.
 */
async function runPool<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try {
        results[index] = await worker(items[index], index);
      } catch (err) {
        console.warn(`[generate-trip] Pool worker failed on item ${index}:`, err);
        results[index] = null as R;
      }
    }
  });

  await Promise.all(runners);
  return results;
}

/**
 * Derives the same cache key the client builds in tripService.buildDeckId.
 */
function buildDeckId(
  destination: string,
  preferences: Record<string, unknown>,
  days: number,
): string {
  const dest = destination.trim().toLowerCase().replace(/\s+/g, " ");
  const prefs = preferences || {};
  const parts = Object.keys(prefs)
    .sort()
    .map((key) => {
      const value = preferences[key];
      if (value == null) return "";
      if (Array.isArray(value)) return `${key}=${value.join(",")}`;
      return `${key}=${String(value)}`;
    })
    .filter(Boolean);
  return `${dest}::${[...parts, `days=${days}`].join("|")}`;
}

function createDeckHelpers(admin: AdminClient) {
  return {
    async insertCard(deckId: string, position: number, loc: LocationSuggestion, place: EnrichedPlace) {
      const res = await admin.post<{ id: string }[]>(
        "trip_cards",
        {
          deck_id: deckId,
          position,
          name: place.title,
          category: loc.category,
          style_hint: CATEGORY_TO_STYLE[loc.category] || "balanced",
          thumbnail_url: place.thumbnail,
          latitude: place.lat,
          longitude: place.lng,
          place_id: place.placeId,
          rating: place.rating,
          review_count: place.reviewCount,
          address_or_area: place.address,
          estimated_duration_min: loc.estimatedDuration,
        },
        { Prefer: "return=representation" },
      );
      if (!res.ok) {
        console.warn(`[generate-trip] Card insert failed: ${res.status} ${res.errorText}`);
        return null;
      }
      return Array.isArray(res.data) ? res.data[0] ?? null : null;
    },
    async clearDeckCards(deckId: string) {
      try {
        return await admin.remove(`trip_cards?deck_id=eq.${encodeURIComponent(deckId)}`);
      } catch (err) {
        console.warn(`[generate-trip] Card clear failed:`, err);
        return false;
      }
    },
    async linkTripToDeck(tripId: string, deckId: string) {
      try {
        await admin.upsert("trip_deck_links?on_conflict=trip_id", {
          trip_id: tripId,
          deck_id: deckId,
        });
      } catch (err) {
        console.warn(`[generate-trip] Trip link failed:`, err);
      }
    },
    async updateDeck(deckId: string, patch: Record<string, unknown>) {
      try {
        return await admin.patch(`curated_decks?id=eq.${encodeURIComponent(deckId)}`, patch);
      } catch (err) {
        console.warn(`[generate-trip] Deck update failed:`, err);
        return false;
      }
    },
    async markDeckFailed(deckId: string, code: DeckFailureCode, message: string) {
      try {
        await admin.patch(`curated_decks?id=eq.${encodeURIComponent(deckId)}`, {
          status: "failed",
          error_code: code,
          error_message: message.slice(0, 500),
        });
      } catch (err) {
        console.warn(`[generate-trip] Failed to mark deck failed:`, err);
      }
    },
    async setCardImage(cardId: string, storagePath: string) {
      try {
        await admin.patch(`trip_cards?id=eq.${cardId}`, {
          img_storage_path: storagePath,
        });
      } catch (err) {
        console.warn(`[generate-trip] Card image update failed:`, err);
      }
    },
    async loadPlacesCache(normDestination: string): Promise<Map<string, EnrichedPlace>> {
      const cache = new Map<string, EnrichedPlace>();
      try {
        const rows = await admin.get<PlacesCacheRow[]>(
          `places_cache?destination=eq.${encodeURIComponent(normDestination)}` +
            `&select=normalized_name,title,lat,lng,place_id,rating,review_count,address,photo_url&limit=250`,
        );
        for (const row of rows || []) {
          if (
            typeof row.lat === "number" &&
            typeof row.lng === "number" &&
            row.photo_url
          ) {
            cache.set(row.normalized_name, {
              title: row.title,
              lat: row.lat,
              lng: row.lng,
              placeId: row.place_id || "",
              thumbnail: row.photo_url,
              rating: row.rating != null ? Number(row.rating) : null,
              reviewCount: row.review_count != null ? Number(row.review_count) : null,
              address: row.address || "",
              fromCache: true,
            });
          }
        }
      } catch {
        // Gracefully ignore if places_cache migration has not been applied yet.
      }
      return cache;
    },
    async savePlacesCache(
      normDestination: string,
      entries: { normalizedName: string; place: EnrichedPlace }[],
    ) {
      if (entries.length === 0) return;
      try {
        const now = new Date().toISOString();
        const deduped = new Map<string, Record<string, unknown>>();
        for (const { normalizedName, place } of entries) {
          deduped.set(normalizedName, {
            normalized_name: normalizedName,
            destination: normDestination,
            title: place.title,
            lat: place.lat,
            lng: place.lng,
            place_id: place.placeId || null,
            rating: place.rating,
            review_count: place.reviewCount,
            address: place.address || null,
            photo_url: place.thumbnail,
            updated_at: now,
          });
        }
        await admin.upsert(
          "places_cache?on_conflict=normalized_name,destination",
          Array.from(deduped.values()),
        );
      } catch {
        // Gracefully ignore if places_cache table is not migrated yet.
      }
    },
  };
}

async function upgradePhoto(
  admin: AdminClient,
  helpers: ReturnType<typeof createDeckHelpers>,
  cardId: string,
  hotlink: string,
): Promise<void> {
  try {
    const res = await fetch(hotlink, {
      headers: { "User-Agent": "Mozilla/5.0 jet2holiday" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return;

    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) return;

    const bytes = await res.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > 5_000_000) return;

    const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    const ext = contentType.includes("png")
      ? "png"
      : contentType.includes("webp")
        ? "webp"
        : "jpg";
    const path = `decks/${cardId}/${rand}.${ext}`;

    if (await admin.uploadStorage(PHOTO_BUCKET, path, bytes, contentType)) {
      await helpers.setCardImage(cardId, path);
    }
  } catch (err) {
    console.warn(`[generate-trip] Photo upgrade failed for card ${cardId}:`, err);
  }
}

/** Enriches a single location via Google Places API (New) `places:searchText`. */
async function enrichWithGooglePlaces(
  loc: LocationSuggestion,
  destination: string,
  apiKey: string,
  deadline: number,
): Promise<EnrichedPlace | null> {
  const budget = deadline - Date.now();
  if (budget <= 0) return null;
  const timeoutMs = Math.min(GOOGLE_PLACES_TIMEOUT_MS, budget);

  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask":
        "places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.photos",
    },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      textQuery: `${loc.name}, ${destination}`,
      maxResultCount: 3,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.warn(
      `[generate-trip] Google Places error ${res.status} for "${loc.name}": ${errText.slice(0, 160)}`,
    );
    return null;
  }

  const data = await res.json();
  const places = Array.isArray(data?.places) ? data.places : [];

  for (const item of places) {
    const lat = item?.location?.latitude;
    const lng = item?.location?.longitude;
    const photoName = item?.photos?.[0]?.name;
    if (typeof lat !== "number" || typeof lng !== "number" || !photoName) continue;

    // Resolve keyless CDN photoUri via skipHttpRedirect=true so the API key is
    // never persisted to the database or exposed to clients.
    let thumbnail = "";
    try {
      const mediaBudget = deadline - Date.now();
      if (mediaBudget > 500) {
        const mediaRes = await fetch(
          `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=800&skipHttpRedirect=true`,
          {
            headers: { "X-Goog-Api-Key": apiKey },
            signal: AbortSignal.timeout(Math.min(5_000, mediaBudget)),
          },
        );
        if (mediaRes.ok) {
          const mediaData = await mediaRes.json();
          if (typeof mediaData?.photoUri === "string" && mediaData.photoUri.trim()) {
            thumbnail = mediaData.photoUri.trim();
          }
        }
      }
    } catch {
      // Fall through to next candidate if media resolution fails.
    }

    if (thumbnail) {
      return {
        title: item?.displayName?.text || loc.name,
        lat,
        lng,
        placeId: item.id || "",
        thumbnail,
        rating: typeof item.rating === "number" ? item.rating : null,
        reviewCount: typeof item.userRatingCount === "number" ? item.userRatingCount : null,
        address: item.formattedAddress || "",
      };
    }
  }

  return null;
}

const LOCATION_RESPONSE_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      name: { type: "STRING" },
      category: { type: "STRING", enum: CATEGORIES },
      estimated_duration_min: { type: "INTEGER" },
    },
    required: ["name", "category", "estimated_duration_min"],
  },
};

Deno.serve(async (req: Request) => {
  const cors = handleCors(req);
  if (cors) return cors;

  const requestStartedAt = Date.now();

  const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
  const GOOGLE_PLACES_API_KEY = Deno.env.get("GOOGLE_PLACES_API_KEY");
  const SERP_API_KEY = Deno.env.get("SERP_API_KEY");
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SECRET_KEY = resolveSecretKey();

  if (!GEMINI_API_KEY || (!GOOGLE_PLACES_API_KEY && !SERP_API_KEY)) {
    return jsonResponse(
      { error: "GEMINI_API_KEY or place search provider key not configured" },
      500,
    );
  }
  if (!SUPABASE_URL) {
    return jsonResponse({ error: "Supabase credentials not configured" }, 500);
  }
  if (!SECRET_KEY) {
    return jsonResponse({ error: "No service-role key available for card writes" }, 500);
  }

  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;
  const userId = auth.userId;

  let body: {
    destination?: string;
    startDate?: string | null;
    endDate?: string | null;
    preferences?: Record<string, unknown>;
    deckId?: string;
    tripId?: string;
    force?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const destination = (body.destination || "").trim();
  if (!destination) return jsonResponse({ error: "destination is required" }, 400);

  const tripDays = normaliseDays(
    body.startDate && body.endDate
      ? Math.round(
          (new Date(body.endDate!).getTime() - new Date(body.startDate!).getTime()) /
            86_400_000,
        ) + 1
      : null,
  );
  const targetCardCount = cardTargetForDays(tripDays);
  const capCardCount = cardCapForDays(tripDays);

  const preferences = body.preferences || {};
  const deckId = buildDeckId(destination, preferences, tripDays);
  const admin = createAdminClient(SUPABASE_URL, SECRET_KEY);
  const helpers = createDeckHelpers(admin);

  const deckRows = await admin
    .get<Record<string, unknown>[]>(
      `curated_decks?id=eq.${encodeURIComponent(deckId)}&select=*`,
    )
    .catch(() => []);

  const existing = Array.isArray(deckRows) ? deckRows[0] : undefined;

  if (existing?.status === "ready" && !body.force) {
    if (body.tripId) await helpers.linkTripToDeck(body.tripId, deckId);
    return jsonResponse({ deckId, isGenerator: false, status: "ready", generated: false });
  }

  if (
    existing &&
    existing.status === "pending" &&
    existing.claimed_by !== userId &&
    !body.force
  ) {
    if (body.tripId) await helpers.linkTripToDeck(body.tripId, deckId);
    return jsonResponse({ deckId, isGenerator: false, status: "pending", generated: false });
  }

  const clientDeckId = typeof body.deckId === "string" ? body.deckId.trim() : "";
  if (clientDeckId && clientDeckId !== deckId) {
    console.error(
      `[generate-trip] DECK KEY MISMATCH for "${destination}" — ` +
        `client will read "${clientDeckId}" but this function writes "${deckId}". ` +
        `The two buildDeckId implementations have drifted; the client will find no cards.`,
    );
  }

  const claimedAt = new Date().toISOString();
  if (!existing) {
    const insertRes = await admin.post(
      "curated_decks",
      {
        id: deckId,
        destination,
        preferences_text: Object.keys(preferences)
          .sort()
          .map((k) => {
            const v = preferences[k];
            if (v == null) return "";
            return `${k}=${Array.isArray(v) ? v.join(",") : String(v)}`;
          })
          .filter(Boolean)
          .join("|"),
        status: "pending",
        claimed_by: userId,
        claimed_at: claimedAt,
      },
      { Prefer: "return=representation" },
    );

    if (!insertRes.ok && insertRes.status === 409) {
      if (body.tripId) await helpers.linkTripToDeck(body.tripId, deckId);
      return jsonResponse({ deckId, isGenerator: false, status: "pending", generated: false });
    }

    if (!insertRes.ok) {
      return jsonResponse(
        {
          deckId,
          isGenerator: false,
          status: "failed",
          error_code: DECK_FAILURE.CLAIM_FAILED,
          error: `Deck claim failed (${insertRes.status})`,
        },
        200,
      );
    }
  } else {
    await helpers.updateDeck(deckId, {
      status: "pending",
      claimed_by: userId,
      claimed_at: claimedAt,
      error_message: null,
    });
  }

  const fail = async (code: DeckFailureCode, message: string) => {
    console.error(`[generate-trip] FAILED (${code}) for "${destination}": ${message}`);
    await helpers.markDeckFailed(deckId, code, message);
    return jsonResponse(
      { deckId, isGenerator: true, status: "failed", error_code: code, error: message },
      200,
    );
  };

  try {
    const prefLines = [
      preferences.rhythm ? `Travel rhythm: ${preferences.rhythm}` : "",
      preferences.density ? `Itinerary density: ${preferences.density}` : "",
      preferences.dining ? `Dining style: ${preferences.dining}` : "",
      preferences.foodBudget ? `Food budget: ${preferences.foodBudget}` : "",
      Array.isArray(preferences.dietary) && preferences.dietary.length
        ? `Dietary needs: ${preferences.dietary.join(", ")}`
        : "",
      Array.isArray(preferences.requirements) && preferences.requirements.length
        ? `Access and practical requirements: ${preferences.requirements.join(", ")}`
        : "",
      preferences.note ? `Extra note: ${preferences.note}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const systemInstruction = `You are the jet2holiday Itinerary Agent. Your ONLY job: given a travel destination and a trip length, return a JSON array of the best places to visit there.
Output format: [{"name":"Place name","category":"one of: ${CATEGORIES.join(", ")}","estimated_duration_min":90}]
Rules:
- Aim for ${targetCardCount} locations: that is roughly ${targetCardCount} candidate places for each of ${tripDays} day${tripDays === 1 ? "" : "s"}, and it is what the traveller expects to choose between. Never return more than ${capCardCount}.
- Use the destination to decide where within that to land, not to override it. A small town with genuinely little to offer may come in a little under the target; a big city may run a little over. Padding out a thin destination with filler is worse than returning fewer, real places.
- Each category MUST be exactly one of: ${CATEGORIES.join(", ")}.
- Prefer area-level, well-known, real places (landmarks, neighborhoods, markets, viewpoints) over obscure or hyper-specific spots.
- Set \`estimated_duration_min\` to your best estimate of how long a typical visitor spends at the place, as a plain integer number of minutes. Use your knowledge: a quick viewpoint or market stall is 20–30, a neighbourhood or park is 60–90, a major museum or theme park is 120–180. Never omit it or set it to null.
- No prose, no markdown, no code fences — just the raw JSON array.`;

    const userPrompt = `Destination: ${destination}
Trip length: ${tripDays} day${tripDays === 1 ? "" : "s"}
${prefLines ? `Traveller preferences:\n${prefLines}` : ""}

Return the JSON array of locations now:`;

    const normDestination = normalizeCacheKey(destination);

    // Parallelize independent work while Gemini generates the location list:
    // linking the trip to the deck and pre-loading cached places for this destination.
    const [geminiResult, placesCache] = await Promise.all([
      callGemini({
        apiKey: GEMINI_API_KEY,
        systemInstruction,
        prompt: userPrompt,
        temperature: 0.4,
        maxOutputTokens: 8192,
        responseSchema: LOCATION_RESPONSE_SCHEMA,
        logPrefix: "[generate-trip]",
      }),
      helpers.loadPlacesCache(normDestination),
      body.tripId ? helpers.linkTripToDeck(body.tripId, deckId) : Promise.resolve(),
    ]);

    let parsed: unknown;
    try {
      parsed = JSON.parse(stripJsonFence(geminiResult.text));
    } catch {
      return await fail(
        DECK_FAILURE.NO_LOCATIONS,
        "Could not parse location list from Gemini response",
      );
    }

    const rawLocations = Array.isArray(parsed)
      ? parsed
      : (parsed as Record<string, unknown>)?.locations;
    if (!Array.isArray(rawLocations)) {
      return await fail(DECK_FAILURE.NO_LOCATIONS, "Gemini response was not a location array");
    }

    const locations: LocationSuggestion[] = rawLocations
      .map((l: Record<string, unknown>) => ({
        name: typeof l?.name === "string" ? l.name.trim() : "",
        category:
          typeof l?.category === "string" && CATEGORIES.includes(l.category)
            ? l.category
            : "culture",
        estimatedDuration:
          typeof l?.estimated_duration_min === "number" &&
          Number.isFinite(l.estimated_duration_min) &&
          l.estimated_duration_min > 0
            ? Math.round(l.estimated_duration_min)
            : null,
      }))
      .filter((l: LocationSuggestion) => l.name.length > 0)
      .slice(0, capCardCount);

    if (locations.length === 0) {
      return await fail(DECK_FAILURE.NO_LOCATIONS, "Gemini returned no usable locations");
    }

    // Publish location_count and retire stale cards in parallel before inserts.
    await Promise.all([
      helpers.updateDeck(deckId, { location_count: locations.length }),
      existing ? helpers.clearDeckCards(deckId) : Promise.resolve(),
    ]);

    console.log(
      `[generate-trip] Enriching ${locations.length} locations for "${destination}" ` +
        `(cache entries: ${placesCache.size}, provider: ${GOOGLE_PLACES_API_KEY ? "google_places" : "serpapi"})`,
    );

    const deadline = Date.now() + enrichmentBudgetMs(requestStartedAt);

    const searchSerp = async (q: string): Promise<Record<string, unknown> | null> => {
      if (!SERP_API_KEY) return null;
      const params = new URLSearchParams({
        engine: "google_maps",
        q,
        type: "search",
        api_key: SERP_API_KEY,
      });

      const budget = deadline - Date.now();
      if (budget <= 0) return null;
      const timeoutMs = Math.min(SERP_TIMEOUT_MS, budget);

      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await fetch(`https://serpapi.com/search.json?${params}`, {
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (res.status === 429 && attempt === 0) {
          console.warn(`[generate-trip] SerpApi rate limited on "${q}", backing off`);
          await new Promise((r) => setTimeout(r, SERP_429_BACKOFF_MS));
          continue;
        }

        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          console.warn(
            `[generate-trip] SerpApi error ${res.status} for "${q}":`,
            errText.slice(0, 200),
          );
          return null;
        }

        return await res.json();
      }

      return null;
    };

    const enrichWithSerp = async (loc: LocationSuggestion): Promise<EnrichedPlace | null> => {
      const queryCandidates = [`${loc.name}, ${destination}`];
      if (!loc.name.toLowerCase().includes(destination.toLowerCase())) {
        queryCandidates.push(loc.name);
      }

      for (const q of queryCandidates) {
        const data = await searchSerp(q);
        if (!data) continue;

        const results: Record<string, any>[] = [];
        if (data.place_results) results.push(data.place_results as Record<string, any>);
        if (Array.isArray(data.local_results)) {
          results.push(...(data.local_results as Record<string, any>[]));
        }

        for (const item of results) {
          const lat = item?.gps_coordinates?.latitude;
          const lng = item?.gps_coordinates?.longitude;
          if (typeof lat !== "number" || typeof lng !== "number") continue;

          const thumbnail =
            item.thumbnail ||
            item.photos?.[0]?.thumbnail ||
            item.photos?.[0]?.image ||
            item.photos?.[0]?.photo ||
            item.images?.[0]?.thumbnail ||
            item.images?.[0]?.image ||
            item.image ||
            item.photo ||
            "";

          if (thumbnail && typeof thumbnail === "string" && thumbnail.trim().length > 0) {
            return {
              title: item.title || loc.name,
              lat,
              lng,
              placeId: item.place_id || "",
              thumbnail: thumbnail.trim(),
              rating: typeof item.rating === "number" ? item.rating : null,
              reviewCount: typeof item.reviews === "number" ? item.reviews : null,
              address: item.address || "",
            };
          }
        }
      }

      return null;
    };

    const enrichOne = async (loc: LocationSuggestion): Promise<EnrichedPlace | null> => {
      const key = normalizeCacheKey(loc.name);
      const cached = placesCache.get(key);
      if (cached) return cached;

      if (GOOGLE_PLACES_API_KEY) {
        const gp = await enrichWithGooglePlaces(
          loc,
          destination,
          GOOGLE_PLACES_API_KEY,
          deadline,
        );
        if (gp) return gp;
      }

      if (SERP_API_KEY) {
        return await enrichWithSerp(loc);
      }

      return null;
    };

    let inserted = 0;
    let cacheHits = 0;
    let photoMisses = 0;
    let insertFailures = 0;
    const photoUpgrades: Promise<void>[] = [];
    const newCacheEntries: { normalizedName: string; place: EnrichedPlace }[] = [];

    const enrichmentStartedAt = Date.now();
    const concurrency = GOOGLE_PLACES_API_KEY
      ? GOOGLE_PLACES_CONCURRENCY
      : SERP_CONCURRENCY;

    await runPool(locations, concurrency, async (loc, index) => {
      if (Date.now() >= deadline) {
        console.log(
          `[generate-trip] Wall clock budget exhausted after ` +
            `${Date.now() - requestStartedAt}ms, skipping "${loc.name}"`,
        );
        return null;
      }

      const found = await enrichOne(loc);
      if (!found) {
        photoMisses += 1;
        console.log(
          `[generate-trip] No photo-verified result for "${loc.name}" in "${destination}"`,
        );
        return null;
      }

      if (found.fromCache) {
        cacheHits += 1;
      } else {
        newCacheEntries.push({
          normalizedName: normalizeCacheKey(loc.name),
          place: found,
        });
      }

      const row = await helpers.insertCard(deckId, index, loc, found);
      if (!row) {
        insertFailures += 1;
        return null;
      }

      inserted += 1;
      console.log(
        `[generate-trip] Inserted [${inserted}/${locations.length}]: "${found.title}"${found.fromCache ? " (cache)" : ""}`,
      );

      photoUpgrades.push(upgradePhoto(admin, helpers, row.id, found.thumbnail));
      return found;
    });

    console.log(
      `[generate-trip] Completed enrichment for "${destination}" in ${Date.now() - enrichmentStartedAt}ms: ` +
        `${inserted}/${locations.length} spots with verified photos ` +
        `(${cacheHits} cache hits, ${photoMisses} without a photo, ${insertFailures} failed to save)`,
    );

    if (inserted === 0) {
      if (insertFailures > 0) {
        return await fail(
          DECK_FAILURE.STORAGE_FAULT,
          `Found ${locations.length} photo-verified places but could not save any of them ` +
            `(${insertFailures} database insert${insertFailures === 1 ? "" : "s"} failed). ` +
            `This is a storage fault, not a missing-photo problem — check the trip_cards schema ` +
            `against the deployed function.`,
        );
      }
      return await fail(
        DECK_FAILURE.NO_PHOTO_RESULTS,
        `No location had a usable photo (${photoMisses}/${locations.length} searched).`,
      );
    }

    if (insertFailures > 0) {
      console.warn(
        `[generate-trip] Deck for "${destination}" is partial: ${insertFailures} photo-verified ` +
          `places could not be saved and are missing from the deck.`,
      );
    }

    await helpers.updateDeck(deckId, { status: "ready", card_count: inserted });

    // Run photo upgrades and places_cache persistence in the background so the
    // response returns immediately once all cards and ready status are committed.
    const backgroundWork = Promise.allSettled([
      ...photoUpgrades,
      helpers.savePlacesCache(normDestination, newCacheEntries),
    ]);
    if (
      typeof EdgeRuntime !== "undefined" &&
      typeof EdgeRuntime.waitUntil === "function"
    ) {
      EdgeRuntime.waitUntil(backgroundWork);
    }

    return jsonResponse({
      deckId,
      isGenerator: true,
      status: "ready",
      generated: true,
      count: inserted,
    });
  } catch (err) {
    if (err instanceof GeminiUnavailableError) {
      return await fail(DECK_FAILURE.PROVIDER_UNAVAILABLE, err.message);
    }
    return await fail(DECK_FAILURE.UNKNOWN, String(err));
  }
});
