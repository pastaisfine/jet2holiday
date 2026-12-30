import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  createAdminClient,
  handleCors,
  jsonResponse,
  requireAuth,
  resolveSecretKey,
} from "../_shared/auth.ts";
import {
  callGemini,
  compactJson,
  stripJsonFence,
} from "../_shared/gemini.ts";

const CATEGORIES = [
  "food",
  "culture",
  "nature",
  "shopping",
  "nightlife",
  "wellness",
] as const;

type Category = (typeof CATEGORIES)[number];

const PHOTO_BUCKET = "trip-photos";
const EVIDENCE_CAP = 12;
const MIN_STOPS_PER_DAY = 2;
const MAX_STOPS_PER_DAY = 6;
const OPTIMIZE_MAX_COORDS = 12;

type SummaryRow = {
  user_id: string;
  style_name: string;
  tagline: string;
  interests: string[];
  dislikes: string[];
  pace: string;
  dining_preference: string;
  budget_preference: string;
  dietary_constraints: string[];
  priorities: string[];
  constraints: string[];
  reasoning_insights: string[];
  swipe_count: number;
};

type CardRow = {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  estimated_duration_min: number | null;
  rating: number | null;
  review_count: number | null;
  address_or_area: string | null;
  latitude: number | null;
  longitude: number | null;
  thumbnail_url: string | null;
  img_storage_path: string | null;
};

type SwipeRow = {
  user_id: string;
  card_name: string;
  direction: string;
  category: string | null;
};

type Member = {
  user_id: string;
  role: string;
  username: string;
};

type GroupProfile = {
  group_priorities: string[];
  group_conflicts: {
    topic: string;
    members_a: string[];
    members_b: string[];
    resolution: string;
  }[];
  hard_constraints: string[];
  recommended_balance: Record<string, string>;
  trip_style: string;
};

type PlanStop = {
  card_id: string;
  name: string;
  category: string;
  area: string;
  description: string;
  img: string;
  lat: number | null;
  lng: number | null;
  estimated_duration_min: number | null;
  rating: number | null;
  why: string;
};

type PlanDay = {
  day_index: number;
  date: string | null;
  title: string;
  transport_mode: "walking" | "driving";
  stops: PlanStop[];
};

// ---- Deterministic day scheduler (mirrors src/lib/scheduler.js) -----------

const DAY_BOUNDS: Record<string, { startMin: number; endMin: number; scale: number }> = {
  fast: { startMin: 8 * 60 + 30, endMin: 20 * 60, scale: 0.9 },
  balanced: { startMin: 9 * 60, endMin: 19 * 60, scale: 1 },
  relaxed: { startMin: 10 * 60, endMin: 18 * 60 + 30, scale: 1.15 },
};

const CATEGORY_DURATION_MIN: Record<string, number> = {
  food: 60,
  culture: 90,
  nature: 75,
  shopping: 60,
  nightlife: 90,
  wellness: 60,
};

const MODE_SPEED_MPS: Record<string, number> = {
  walking: 1.35,
  driving: 8.3,
};

function formatClock(minutesSinceMidnight: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(minutesSinceMidnight)));
  const hours = Math.floor(clamped / 60);
  const minutes = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function haversineMeters(
  a: { lat: number | null; lng: number | null } | undefined,
  b: { lat: number | null; lng: number | null } | undefined,
): number {
  if (!a || !b) return 0;
  if (typeof a.lat !== "number" || typeof a.lng !== "number") return 0;
  if (typeof b.lat !== "number" || typeof b.lng !== "number") return 0;

  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

function stopDurationMinutes(
  stop: { estimatedDuration?: number | null; category?: string },
  paceScale = 1,
): number {
  const recorded =
    typeof stop.estimatedDuration === "number" &&
    Number.isFinite(stop.estimatedDuration) &&
    stop.estimatedDuration > 0
      ? stop.estimatedDuration
      : null;
  const base = recorded ?? CATEGORY_DURATION_MIN[stop.category || ""] ?? 75;
  const scaled = base * paceScale;
  return Math.round(Math.min(Math.max(scaled, 20), 180) / 5) * 5;
}

function scheduleDay(args: {
  stops: {
    id: string;
    name: string;
    category: string;
    area: string;
    description: string;
    img: string;
    lat: number | null;
    lng: number | null;
    estimatedDuration: number | null;
    rating: number | null;
    why: string;
  }[];
  legs: { distanceMeters: number; durationSec: number }[];
  transportMode: "walking" | "driving";
  pace: "fast" | "balanced" | "relaxed";
}) {
  const { stops: ordered, legs, transportMode, pace } = args;
  const bounds = DAY_BOUNDS[pace] || DAY_BOUNDS.balanced;
  const scale = bounds.scale;

  if (ordered.length === 0) {
    return {
      stops: [],
      startTime: formatClock(bounds.startMin),
      endTime: formatClock(bounds.startMin),
      totalMinutes: 0,
      travelMinutes: 0,
      overflow: false,
    };
  }

  const dayStart = bounds.startMin;

  const legFor = (index: number) => {
    const provided = legs[index];
    if (provided) {
      const distance = Number.isFinite(provided.distanceMeters)
        ? Math.round(provided.distanceMeters)
        : 0;
      const durationSec = Number.isFinite(provided.durationSec)
        ? provided.durationSec
        : 0;
      if (distance > 0 || durationSec > 0) {
        return {
          distanceMeters: distance,
          durationMin: Math.max(durationSec > 0 ? 1 : 0, Math.ceil(durationSec / 60)),
          estimated: false,
        };
      }
    }

    const from = ordered[index];
    const to = ordered[index + 1];
    const distance = haversineMeters(from, to);
    const speed = MODE_SPEED_MPS[transportMode] || MODE_SPEED_MPS.walking;
    const durationMin = Math.max(
      distance > 0 ? 1 : 0,
      Math.ceil((distance * 1.25) / speed / 60),
    );
    return { distanceMeters: distance, durationMin, estimated: true };
  };

  let cursor = dayStart;
  let travelMinutes = 0;
  let overflow = false;

  const legTimes = ordered.map((_, index) => (index > 0 ? legFor(index - 1) : null));

  const scheduled = ordered.map((stop, index) => {
    const incoming = legTimes[index];
    if (incoming) {
      cursor += incoming.durationMin;
      travelMinutes += incoming.durationMin;
    }

    const durationMin = stopDurationMinutes(stop, scale);
    const startMin = cursor;
    const endMin = cursor + durationMin;
    cursor = endMin;

    const late = endMin > bounds.endMin;
    if (late) overflow = true;

    const isFood = stop.category === "food";
    const lunch = isFood && startMin >= 11 * 60 && startMin < 14 * 60;

    return {
      ...stop,
      t: formatClock(startMin),
      end: formatClock(endMin),
      durationMin,
      leg: index < ordered.length - 1 ? legTimes[index + 1] : null,
      lunch,
      late,
    };
  });

  return {
    stops: scheduled,
    startTime: formatClock(dayStart),
    endTime: formatClock(cursor),
    totalMinutes: cursor - dayStart,
    travelMinutes,
    overflow,
  };
}

/**
 * Calls Mapbox Optimization API once per day and extracts stop order, route
 * geometry, and per-leg distance/duration directly from `trips[0]` (zero
 * redundant Directions API calls).
 */
async function optimizeAndRouteDay(
  day: PlanDay,
  mapboxToken: string,
  pace: "fast" | "balanced" | "relaxed",
) {
  const stops = Array.isArray(day.stops) ? day.stops : [];
  let ordered = stops;
  let geometry: unknown = null;
  let legs: { distanceMeters: number; durationSec: number }[] = [];

  const validCoords = stops.every(
    (s) => typeof s.lat === "number" && typeof s.lng === "number",
  );

  if (stops.length >= 2 && stops.length <= OPTIMIZE_MAX_COORDS && validCoords) {
    const coords = stops.map((s) => `${s.lng},${s.lat}`).join(";");
    const profile = day.transport_mode === "driving" ? "driving" : "walking";
    const url =
      `https://api.mapbox.com/optimized-trips/v1/mapbox/${profile}/${coords}` +
      `?roundtrip=false&source=first&destination=last&geometries=geojson&overview=full&access_token=${mapboxToken}`;

    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (res.ok) {
        const data = await res.json();
        const waypoints = data?.waypoints;
        if (Array.isArray(waypoints) && waypoints.length === stops.length) {
          const order = waypoints
            .map((wp: { waypoint_index?: number }, inputIndex: number) => ({
              inputIndex,
              position: Number.isFinite(wp?.waypoint_index)
                ? (wp.waypoint_index as number)
                : inputIndex,
            }))
            .sort((a, b) => a.position - b.position)
            .map((entry) => entry.inputIndex);

          if (order.length === stops.length) {
            ordered = order.map((idx) => stops[idx]);
          }
        }

        const trip0 = data?.trips?.[0];
        if (trip0) {
          geometry = trip0.geometry || null;
          legs = Array.isArray(trip0.legs)
            ? trip0.legs.map((leg: { distance?: number; duration?: number }) => ({
                distanceMeters: Number.isFinite(leg?.distance) ? (leg.distance as number) : 0,
                durationSec: Number.isFinite(leg?.duration) ? (leg.duration as number) : 0,
              }))
            : [];
        }
      }
    } catch (err) {
      console.warn(`[group-planner] Mapbox optimization failed for day ${day.day_index}:`, err);
    }
  }

  const schedule = scheduleDay({
    stops: ordered.map((s) => ({
      id: s.card_id,
      name: s.name,
      category: s.category,
      area: s.area,
      description: s.description,
      img: s.img,
      lat: s.lat,
      lng: s.lng,
      estimatedDuration: s.estimated_duration_min,
      rating: s.rating,
      why: s.why,
    })),
    legs,
    transportMode: day.transport_mode,
    pace,
  });

  return {
    day_index: day.day_index,
    date: day.date,
    title: day.title,
    transport_mode: day.transport_mode,
    geometry,
    startTime: schedule.startTime,
    endTime: schedule.endTime,
    totalMinutes: schedule.totalMinutes,
    travelMinutes: schedule.travelMinutes,
    overflow: schedule.overflow,
    stops: schedule.stops,
  };
}

// ---- Helpers --------------------------------------------------------------

function toStringArray(value: unknown, cap = 10): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, cap);
}

function categoryOf(card: CardRow): Category {
  return CATEGORIES.includes(card.category as Category)
    ? (card.category as Category)
    : "culture";
}

function photoUrl(supabaseUrl: string, card: CardRow): string {
  if (card.img_storage_path) {
    return `${supabaseUrl}/storage/v1/object/public/${PHOTO_BUCKET}/${card.img_storage_path}`;
  }
  return card.thumbnail_url || "";
}

function deriveTripStyle(summaries: SummaryRow[]): string {
  const paces = summaries.map((s) => (s.pace || "").toLowerCase()).filter(Boolean);
  if (paces.length === 0) return "balanced";

  const slow = paces.filter(
    (p) => p.includes("slow") || p.includes("relax") || p.includes("leisur"),
  ).length;
  const fast = paces.filter(
    (p) => p.includes("fast") || p.includes("packed") || p.includes("active"),
  ).length;

  if (slow >= Math.ceil(paces.length * 0.6)) return "relaxed";
  if (fast >= Math.ceil(paces.length * 0.6)) return "fast-paced";
  return "balanced";
}

const CATEGORY_LABELS: Record<Category, string> = {
  food: "Food",
  culture: "Attractions",
  nature: "Nature",
  shopping: "Shopping",
  nightlife: "Nightlife",
  wellness: "Wellness",
};

const CATEGORY_KEYWORDS: Record<Category, string[]> = {
  food: ["food", "cuisine", "dining", "eat", "restaurant", "street food", "brunch"],
  culture: ["culture", "history", "museum", "landmark", "temple", "heritage", "architecture"],
  nature: ["nature", "park", "outdoor", "hike", "beach", "garden", "waterfall", "island"],
  shopping: ["shopping", "market", "mall", "boutique", "souvenir"],
  nightlife: ["nightlife", "bar", "night", "party", "club"],
  wellness: ["wellness", "spa", "relax", "massage", "yoga"],
};

function labelFor(category: string): string {
  return CATEGORIES.includes(category as Category)
    ? CATEGORY_LABELS[category as Category]
    : "Attractions";
}

function buildRationale(args: {
  summaries: SummaryRow[];
  memberCount: number;
  cardTally: { name: string; likes: string[]; skips: string[] }[];
  groupProfile: GroupProfile;
  days: PlanDay[];
}): { bullets: string[]; days: Record<string, string> } {
  const { summaries, memberCount, cardTally, groupProfile, days } = args;
  const bullets: string[] = [];

  const memberCategoryCount = new Map<Category, number>();
  for (const category of CATEGORIES) {
    const keywords = CATEGORY_KEYWORDS[category];
    const count = summaries.filter((summary) => {
      const text = [...(summary.interests || []), ...(summary.priorities || [])]
        .join(" ")
        .toLowerCase();
      return keywords.some((keyword) => text.includes(keyword));
    }).length;
    memberCategoryCount.set(category, count);
  }

  const topCategories = [...memberCategoryCount.entries()]
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);

  for (const [category, count] of topCategories.slice(0, 2)) {
    if (count >= 2 || memberCount === 1) {
      bullets.push(
        `${CATEGORY_LABELS[category]} was a priority for ${count} of ${memberCount} travellers.`,
      );
    }
  }

  const moderate = summaries.filter((summary) => {
    const pace = (summary.pace || "").toLowerCase();
    return !pace.includes("fast") && !pace.includes("packed");
  }).length;
  if (memberCount > 1 && moderate >= Math.ceil(memberCount / 2)) {
    bullets.push(`${moderate} of ${memberCount} travellers preferred a moderate pace.`);
  }

  const topCard = cardTally.find((row) => row.likes.length >= 2);
  if (topCard) {
    bullets.push(`${topCard.name} was highly preferred by ${topCard.likes.length} travellers.`);
  }

  const conflict = groupProfile.group_conflicts[0];
  if (conflict) {
    bullets.push(`${conflict.topic} split the group — resolved with: ${conflict.resolution}`);
  }

  const dayNotes: Record<string, string> = {};
  const priorityLabels = topCategories.slice(0, 2).map(([category]) => CATEGORY_LABELS[category]);
  for (const day of days) {
    const labels = [...new Set(day.stops.map((stop) => labelFor(stop.category)))];
    const parts: string[] = [];
    if (labels.length > 0) {
      parts.push(`Built around ${labels.slice(0, 3).join(", ")}`);
      if (labels.some((label) => priorityLabels.includes(label))) {
        parts.push("matching the group's shared priorities");
      }
    }
    const liked = day.stops.find((stop) =>
      cardTally.some((row) => row.name === stop.name && row.likes.length >= 2),
    );
    if (liked) {
      const likes = cardTally.find((row) => row.name === liked.name)?.likes.length ?? 0;
      parts.push(`includes ${liked.name}, liked by ${likes}`);
    }
    dayNotes[String(day.day_index)] = parts.length > 0 ? `${parts.join(", ")}.` : "";
  }

  return { bullets: bullets.slice(0, 5), days: dayNotes };
}

function maxStopsPerDay(groupProfile: GroupProfile): number {
  for (const constraint of groupProfile.hard_constraints || []) {
    const match = String(constraint).match(/(\d+)\s*(?:activities|stops|places)\s*(?:per day|\/day)?/i);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n)) return Math.min(Math.max(n, MIN_STOPS_PER_DAY), 8);
    }
    const maxMatch = String(constraint).match(/max(?:imum)?\s*(?:of\s*)?(\d+)/i);
    if (maxMatch) {
      const n = Number.parseInt(maxMatch[1], 10);
      if (Number.isFinite(n)) return Math.min(Math.max(n, MIN_STOPS_PER_DAY), 8);
    }
  }
  return MAX_STOPS_PER_DAY;
}

function isoDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

const COMBINED_PLAN_SCHEMA = {
  type: "OBJECT",
  properties: {
    group_profile: {
      type: "OBJECT",
      properties: {
        group_priorities: { type: "ARRAY", items: { type: "STRING" } },
        group_conflicts: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              topic: { type: "STRING" },
              members_a: { type: "ARRAY", items: { type: "STRING" } },
              members_b: { type: "ARRAY", items: { type: "STRING" } },
              resolution: { type: "STRING" },
            },
            required: ["topic", "members_a", "members_b", "resolution"],
          },
        },
        hard_constraints: { type: "ARRAY", items: { type: "STRING" } },
        recommended_balance: {
          type: "OBJECT",
          properties: {
            food: { type: "STRING", enum: ["high", "medium", "low"] },
            culture: { type: "STRING", enum: ["high", "medium", "low"] },
            nature: { type: "STRING", enum: ["high", "medium", "low"] },
            shopping: { type: "STRING", enum: ["high", "medium", "low"] },
            nightlife: { type: "STRING", enum: ["high", "medium", "low"] },
            wellness: { type: "STRING", enum: ["high", "medium", "low"] },
          },
          required: ["food", "culture", "nature", "shopping", "nightlife", "wellness"],
        },
      },
      required: [
        "group_priorities",
        "group_conflicts",
        "hard_constraints",
        "recommended_balance",
      ],
    },
    days: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          day_index: { type: "INTEGER" },
          title: { type: "STRING" },
          transport_mode: { type: "STRING", enum: ["walking", "driving"] },
          stops: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                card_id: { type: "STRING" },
                why: { type: "STRING" },
              },
              required: ["card_id", "why"],
            },
          },
        },
        required: ["day_index", "title", "transport_mode", "stops"],
      },
    },
  },
  required: ["group_profile", "days"],
};

Deno.serve(async (req: Request) => {
  const cors = handleCors(req);
  if (cors) return cors;

  const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SECRET_KEY = resolveSecretKey();
  const MAPBOX_TOKEN =
    Deno.env.get("MAPBOX_ACCESS_TOKEN") || Deno.env.get("MAPBOX_TOKEN") || "";

  if (!GEMINI_API_KEY) return jsonResponse({ error: "GEMINI_API_KEY not configured" }, 500);
  if (!SUPABASE_URL) return jsonResponse({ error: "Supabase credentials not configured" }, 500);
  if (!SECRET_KEY) return jsonResponse({ error: "No service-role key available" }, 500);

  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;
  const userId = auth.userId;

  let body: { tripId?: string; force?: boolean };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const tripId = (body.tripId || "").trim();
  const force = Boolean(body.force);
  if (!tripId) return jsonResponse({ error: "tripId is required" }, 400);

  const admin = createAdminClient(SUPABASE_URL, SECRET_KEY);
  const encTripId = encodeURIComponent(tripId);

  try {
    // ---- Wave 1: Parallel DB reads (replaces 6 sequential roundtrips) ----
    const [memberships, trips, existingPlans, summaries, deckLinks, swipes] =
      await Promise.all([
        admin.get<{ user_id: string; role: string }[]>(
          `trip_members?trip_id=eq.${encTripId}&select=user_id,role`,
        ),
        admin.get<
          {
            id: string;
            destination: string;
            start_date: string | null;
            end_date: string | null;
            leader_id: string | null;
          }[]
        >(
          `trips?id=eq.${encTripId}&select=id,destination,start_date,end_date,leader_id`,
        ),
        admin.get<Record<string, unknown>[]>(
          `trip_plans?trip_id=eq.${encTripId}&select=*`,
        ),
        admin.get<SummaryRow[]>(
          `preference_summaries?trip_id=eq.${encTripId}&select=*`,
        ),
        admin.get<{ deck_id: string }[]>(
          `trip_deck_links?trip_id=eq.${encTripId}&select=deck_id`,
        ),
        admin.get<SwipeRow[]>(
          `swipes?trip_id=eq.${encTripId}&select=user_id,card_name,direction,category`,
        ),
      ]);

    if (!memberships.some((m) => m.user_id === userId)) {
      return jsonResponse({ error: "You are not a member of this trip." }, 403);
    }

    const trip = trips[0];
    if (!trip) return jsonResponse({ error: "Trip not found." }, 404);

    const existing = existingPlans[0];
    if (existing?.status === "ready" && existing?.candidate_pois && !force) {
      return jsonResponse({ tripId, status: "ready", generated: false });
    }

    if (
      existing?.status === "pending" &&
      !force &&
      existing?.generated_by !== userId &&
      existing?.updated_at &&
      Date.now() - new Date(existing.updated_at as string).getTime() < 120_000
    ) {
      return jsonResponse({ tripId, status: "pending", generated: false });
    }

    if (trip.leader_id !== userId) {
      return jsonResponse(
        { error: "Only the trip creator can build the group plan." },
        403,
      );
    }

    const deckId = deckLinks[0]?.deck_id || null;
    const memberIdsParam = memberships.map((m) => m.user_id).join(",");

    // ---- Wave 2: Claim plan, lock preferences, fetch profiles & cards ----
    const [, , profileRows, cards] = await Promise.all([
      admin.upsert(
        "trip_plans?on_conflict=trip_id",
        {
          trip_id: tripId,
          status: "pending",
          error_message: null,
          generated_by: userId,
        },
        false,
      ),
      admin
        .patch(`trips?id=eq.${encTripId}`, {
          preferences_locked_at: new Date().toISOString(),
        })
        .catch((err) => {
          console.warn("[group-planner] Trip update failed:", err);
          return false;
        }),
      memberIdsParam
        ? admin.get<{ id: string; username: string }[]>(
            `profiles?id=in.(${memberIdsParam})&select=id,username`,
          )
        : Promise.resolve([]),
      deckId
        ? admin.get<CardRow[]>(
            `trip_cards?deck_id=eq.${encodeURIComponent(deckId)}&select=id,name,category,description,estimated_duration_min,rating,review_count,address_or_area,latitude,longitude,thumbnail_url,img_storage_path&order=position.asc`,
          )
        : Promise.resolve([]),
    ]);

    const fail = async (message: string) => {
      console.error(`[group-planner] FAILED for trip ${tripId}: ${message}`);
      await admin
        .patch(`trip_plans?trip_id=eq.${encTripId}`, {
          status: "failed",
          error_message: message.slice(0, 500),
        })
        .catch(() => {});
      return jsonResponse(
        { tripId, status: "failed", generated: true, error: message },
        200,
      );
    };

    if (summaries.length === 0) {
      return await fail("No member has completed their preference analysis yet.");
    }

    const usernameById = new Map(
      profileRows.map((p) => [p.id, p.username || "Traveller"]),
    );

    const summaryByUser = new Map(summaries.map((s) => [s.user_id, s]));
    const members: Member[] = memberships
      .map((m, index) => ({
        user_id: m.user_id,
        role: m.role || "member",
        username: usernameById.get(m.user_id) || `Member ${index + 1}`,
      }))
      .filter((m) => summaryByUser.has(m.user_id));

    if (members.length === 0) {
      return await fail("No member has completed their preference analysis yet.");
    }

    if (cards.length === 0) {
      return await fail("This trip has no swipe deck yet. Generate the deck first.");
    }

    // ---- Build evidence layers -------------------------------------------
    const deckNames = new Set(cards.map((c) => c.name));
    const relevantSwipes = swipes.filter((s) => deckNames.has(s.card_name));
    const includedUserIds = new Set(members.map((m) => m.user_id));
    const includedSwipes = relevantSwipes.filter((s) =>
      includedUserIds.has(s.user_id),
    );

    const evidenceByUser = new Map<string, { liked: string[]; disliked: string[] }>();
    for (const member of members) {
      evidenceByUser.set(member.user_id, { liked: [], disliked: [] });
    }
    for (const swipe of relevantSwipes) {
      const bucket = evidenceByUser.get(swipe.user_id);
      if (!bucket) continue;
      if (swipe.direction === "like") bucket.liked.push(swipe.card_name);
      else if (swipe.direction === "skip") bucket.disliked.push(swipe.card_name);
    }
    for (const bucket of evidenceByUser.values()) {
      bucket.liked = [...new Set(bucket.liked)].slice(0, EVIDENCE_CAP);
      bucket.disliked = [...new Set(bucket.disliked)].slice(0, EVIDENCE_CAP);
    }

    const likesByCardName = new Map<string, string[]>();
    const skipsByCardName = new Map<string, string[]>();
    for (const swipe of includedSwipes) {
      const target = swipe.direction === "like" ? likesByCardName : skipsByCardName;
      const list = target.get(swipe.card_name) || [];
      list.push(usernameById.get(swipe.user_id) || "Member");
      target.set(swipe.card_name, list);
    }

    const cardTally = cards
      .map((card) => ({
        card_id: card.id,
        name: card.name,
        likes: likesByCardName.get(card.name) || [],
        skips: skipsByCardName.get(card.name) || [],
      }))
      .filter((row) => row.likes.length > 0 || row.skips.length > 0)
      .sort((a, b) => (b.likes.length - b.skips.length) - (a.likes.length - a.skips.length));

    const categoryTally = CATEGORIES.map((category) => {
      const matching = includedSwipes.filter((s) => s.category === category);
      return {
        category,
        likes: matching.filter((s) => s.direction === "like").length,
        skips: matching.filter((s) => s.direction === "skip").length,
      };
    }).filter((row) => row.likes > 0 || row.skips > 0);

    const dayCount =
      trip.start_date && trip.end_date
        ? Math.max(
            1,
            Math.round(
              (new Date(trip.end_date).getTime() - new Date(trip.start_date).getTime()) /
                86_400_000,
            ) + 1,
          )
        : 1;

    const dayDates = Array.from({ length: dayCount }, (_, i) => {
      if (!trip.start_date) return null;
      const d = new Date(trip.start_date);
      d.setDate(d.getDate() + i);
      return d.toISOString().slice(0, 10);
    });

    const candidateCards = cards
      .filter((c) => typeof c.latitude === "number" && typeof c.longitude === "number")
      .map((c) => ({
        card_id: c.id,
        name: c.name,
        category: categoryOf(c),
        area: c.address_or_area || "",
        duration_min: c.estimated_duration_min ?? null,
        rating: c.rating ?? null,
        description: (c.description || "").slice(0, 140),
      }));

    if (candidateCards.length === 0) {
      return await fail(
        "None of this trip's deck cards have coordinates, so no route can be built.",
      );
    }

    const layer1 = {
      destination: trip.destination,
      dates: [isoDay(trip.start_date), isoDay(trip.end_date)].filter(Boolean),
      members: members.length,
      trip_style: deriveTripStyle(summaries),
    };

    const layer2: Record<string, unknown> = {};
    for (const member of members) {
      const summary = summaryByUser.get(member.user_id);
      if (!summary) continue;
      layer2[member.username] = {
        style: summary.style_name,
        priorities: summary.priorities,
        interests: summary.interests,
        avoid: [
          ...summary.dislikes,
          ...summary.constraints,
          ...summary.dietary_constraints,
        ].slice(0, 10),
        pace: summary.pace,
        dining: summary.dining_preference,
        budget: summary.budget_preference,
        insights: summary.reasoning_insights.slice(0, 4),
      };
    }

    const layer3: Record<string, unknown> = {};
    for (const member of members) {
      const evidence = evidenceByUser.get(member.user_id);
      if (!evidence || (evidence.liked.length === 0 && evidence.disliked.length === 0)) continue;
      layer3[member.username] = evidence;
    }

    // ---- Single merged Gemini call (Group Profile + Itinerary) -----------
    const combinedSystem = `You are the Group Planner & Itinerary Agent for a group travel planning application.

You receive:
- Layer 1: trip-level constraints (destination, dates, member count, trip style).
- Layer 2: each member's preference summary (priorities, interests, avoid, pace, dining, budget, insights).
- Layer 3: relevant swipe evidence -- only deck cards each member liked or disliked.
- Precomputed tallies: exact per-place and per-category like/skip counts. Trust these numbers over your own reading; never recount.
- Candidate places: places with coordinates from the group's swipe deck.

Produce ONE JSON object containing BOTH \`group_profile\` and \`days\`.

Rules for \`group_profile\`:
- group_priorities: 3-6 ranked themes that most of the group shares, grounded in the summaries and tallies.
- group_conflicts: only genuine splits (e.g. liked by some and skipped by others, opposite paces, dietary limits). Name members by exact display name from Layer 2/3. resolution must be a concrete compromise. If the group agrees, return [].
- hard_constraints: at most 6 genuine limits (dietary needs, mobility, budget, strong exclusions, or "maximum N activities per day" when supported).
- recommended_balance: weighting ("high" | "medium" | "low") across all 6 categories.

Rules for \`days\`:
- Use ONLY \`card_id\` values from the candidate list. Never invent a place or id. Never repeat a card_id across days.
- Return exactly one day object per requested day_index, starting at 0.
- ${MIN_STOPS_PER_DAY}-${MAX_STOPS_PER_DAY} stops per day. Respect any "maximum N activities per day" constraint in hard_constraints.
- Do NOT decide times, arrival order, travel durations, or distances — routing is computed from real map data afterwards.
- Balance categories according to recommended_balance; include one food stop per day when a suitable candidate exists.
- Group nearby candidates into the same day to minimise travel.
- transport_mode: "walking" when stops are close together, "driving" when spread out.
- "title": short 3-6 word name for the day.
- "why": one short sentence tying the stop to the group profile or conflict resolution.
- Return valid JSON only.`;

    const combinedPrompt = `L1:${compactJson(layer1)}
L2:${compactJson(layer2)}
L3:${compactJson(layer3)}
PlaceTally:${compactJson(cardTally.slice(0, 20))}
CategoryTally:${compactJson(categoryTally)}
TripDays:${dayCount} (day_index: ${Array.from({ length: dayCount }, (_, i) => i).join(",")})
Candidates:${compactJson(candidateCards)}
Return the combined {group_profile,days} JSON now.`;

    const geminiResult = await callGemini({
      apiKey: GEMINI_API_KEY,
      systemInstruction: combinedSystem,
      prompt: combinedPrompt,
      temperature: 0.3,
      maxOutputTokens: 6144,
      responseSchema: COMBINED_PLAN_SCHEMA,
      logPrefix: "[group-planner]",
    });

    let combinedParsed: Record<string, unknown>;
    try {
      combinedParsed = JSON.parse(stripJsonFence(geminiResult.text));
    } catch {
      return await fail("Group Planner returned invalid JSON.");
    }

    const plannerParsed = (combinedParsed.group_profile || {}) as Record<string, unknown>;
    const groupProfile: GroupProfile = {
      group_priorities: toStringArray(plannerParsed.group_priorities, 6),
      group_conflicts: Array.isArray(plannerParsed.group_conflicts)
        ? (plannerParsed.group_conflicts as Record<string, unknown>[])
            .map((c) => ({
              topic: typeof c.topic === "string" ? c.topic.trim() : "",
              members_a: toStringArray(c.members_a, 8),
              members_b: toStringArray(c.members_b, 8),
              resolution: typeof c.resolution === "string" ? c.resolution.trim() : "",
            }))
            .filter((c) => c.topic.length > 0)
            .slice(0, 5)
        : [],
      hard_constraints: toStringArray(plannerParsed.hard_constraints, 6),
      recommended_balance: (() => {
        const raw = (plannerParsed.recommended_balance || {}) as Record<string, unknown>;
        const out: Record<string, string> = {};
        for (const category of CATEGORIES) {
          const value = raw[category];
          out[category] = value === "high" || value === "low" ? value : "medium";
        }
        return out;
      })(),
      trip_style: layer1.trip_style,
    };

    const rawDays = Array.isArray(combinedParsed.days)
      ? (combinedParsed.days as Record<string, unknown>[])
      : [];

    // ---- Validate and fill days ------------------------------------------
    const cardById = new Map(cards.map((c) => [c.id, c]));
    const usedCardIds = new Set<string>();
    const perDayCap = maxStopsPerDay(groupProfile);

    const toStop = (cardId: string, why: string): PlanStop | null => {
      const card = cardById.get(cardId);
      if (!card) return null;
      return {
        card_id: card.id,
        name: card.name,
        category: categoryOf(card),
        area: card.address_or_area || "",
        description: card.description || "",
        img: photoUrl(SUPABASE_URL, card),
        lat: card.latitude,
        lng: card.longitude,
        estimated_duration_min: card.estimated_duration_min,
        rating: card.rating,
        why: why.slice(0, 240),
      };
    };

    const days: PlanDay[] = Array.from({ length: dayCount }, (_, dayIndex) => {
      const raw = rawDays.find((d) => Number(d.day_index) === dayIndex) || {};
      const rawStops = Array.isArray(raw.stops)
        ? (raw.stops as Record<string, unknown>[])
        : [];

      const stops: PlanStop[] = [];
      for (const rawStop of rawStops) {
        if (stops.length >= perDayCap) break;
        const cardId = typeof rawStop.card_id === "string" ? rawStop.card_id : "";
        if (!cardId || usedCardIds.has(cardId)) continue;
        const stop = toStop(
          cardId,
          typeof rawStop.why === "string" ? rawStop.why.trim() : "",
        );
        if (!stop) continue;
        usedCardIds.add(cardId);
        stops.push(stop);
      }

      const transportMode = raw.transport_mode === "driving" ? "driving" : "walking";
      const fallbackTitle = stops[0]?.name || `Day ${dayIndex + 1}`;

      return {
        day_index: dayIndex,
        date: dayDates[dayIndex],
        title:
          typeof raw.title === "string" && raw.title.trim()
            ? raw.title.trim()
            : fallbackTitle,
        transport_mode: transportMode,
        stops,
      };
    });

    const affinityOf = (card: CardRow) => {
      const likes = (likesByCardName.get(card.name) || []).length;
      const skips = (skipsByCardName.get(card.name) || []).length;
      return (likes - skips) * 10 + (card.rating ?? 0);
    };
    const unusedPool = cards
      .filter(
        (c) =>
          !usedCardIds.has(c.id) &&
          typeof c.latitude === "number" &&
          typeof c.longitude === "number",
      )
      .sort((a, b) => affinityOf(b) - affinityOf(a));

    for (const day of days) {
      while (
        day.stops.length < MIN_STOPS_PER_DAY &&
        unusedPool.length > 0 &&
        day.stops.length < perDayCap
      ) {
        const card = unusedPool.shift()!;
        usedCardIds.add(card.id);
        const stop = toStop(
          card.id,
          "Fills out the day with a strong group-rated option.",
        );
        if (stop) day.stops.push(stop);
      }
    }

    const unassignedStops = cards
      .filter((c) => !usedCardIds.has(c.id))
      .map((c) => toStop(c.id, ""))
      .filter((s): s is PlanStop => s !== null);

    const candidatePois = { days, unassigned: unassignedStops };

    const stats = {
      travellers: members.length,
      preferences: includedSwipes.length,
      shared: groupProfile.group_priorities.length,
    };

    const rationale = buildRationale({
      summaries: members.map((m) => summaryByUser.get(m.user_id)!).filter(Boolean),
      memberCount: members.length,
      cardTally,
      groupProfile,
      days,
    });

    // ---- Server-side Mapbox routing (all days in parallel) ---------------
    let validatedPlan: Record<string, unknown> | null = null;
    if (MAPBOX_TOKEN) {
      const pace: "fast" | "balanced" | "relaxed" =
        groupProfile.trip_style === "relaxed"
          ? "relaxed"
          : groupProfile.trip_style === "fast-paced"
            ? "fast"
            : "balanced";

      const routedDays = await Promise.all(
        days.map((day) => optimizeAndRouteDay(day, MAPBOX_TOKEN, pace)),
      );

      validatedPlan = {
        version: 1,
        generated_at: new Date().toISOString(),
        pace,
        days: routedDays,
        unassigned: unassignedStops,
      };
    }

    await admin.patch(`trip_plans?trip_id=eq.${encTripId}`, {
      status: "ready",
      error_message: null,
      group_profile: groupProfile,
      candidate_pois: candidatePois,
      validated_plan: validatedPlan,
      generated_by: userId,
      included_members: members.map((m) => m.user_id),
      stats,
      rationale,
      rebuilds: {},
      confirmed_at: null,
      confirmed_by: null,
    });

    console.log(
      `[group-planner] Ready for trip ${tripId}: ${days.length} day(s), ` +
        `${days.reduce((n, d) => n + d.stops.length, 0)} stops, ` +
        `${unassignedStops.length} unassigned, routed=${validatedPlan !== null}.`,
    );

    return jsonResponse({
      tripId,
      status: "ready",
      generated: true,
      groupProfile,
      days: days.length,
      routed: validatedPlan !== null,
    });
  } catch (err) {
    console.error("[group-planner] unexpected error:", err);
    try {
      await admin.patch(`trip_plans?trip_id=eq.${encTripId}`, {
        status: "failed",
        error_message: (err instanceof Error ? err.message : String(err)).slice(0, 500),
      });
    } catch {
      // The row may not exist; nothing more to do.
    }
    return jsonResponse(
      { tripId, status: "failed", error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});
