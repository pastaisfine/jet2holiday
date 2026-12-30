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

// Collective actions on a shared plan that need service-role writes:
//   confirm     the leader's atomic "close voting & confirm plan"
//   rebuild-day the Itinerary Agent rebuilding one day from the group's
//               downvote reasons, capped at three attempts per day

const MAX_DAY_REBUILDS = 3;

type PlanStop = {
  card_id: string;
  name: string;
  category: string;
  area: string;
  lat: number | null;
  lng: number | null;
  [key: string]: unknown;
};

type PlanDay = {
  day_index: number;
  date: string | null;
  title: string;
  transport_mode: string;
  stops: PlanStop[];
};

type PlanRow = {
  trip_id: string;
  status: string;
  group_profile: Record<string, unknown> | null;
  candidate_pois: { days: PlanDay[]; unassigned: PlanStop[] } | null;
  validated_plan: Record<string, unknown> | null;
  rebuilds: Record<
    string,
    { count: number; reasons?: string[]; at?: string; changed?: string[] }
  > | null;
  updated_at: string;
};

type VoteRow = {
  user_id: string;
  day_index: number;
  vote: string;
  reasons: string[] | null;
};

const REBUILD_DAY_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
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
  required: ["title", "stops"],
};

const MAJORITY = (memberCount: number) => Math.ceil(memberCount / 2);

function tallyDay(votes: VoteRow[], dayIndex: number) {
  const dayVotes = votes.filter((v) => v.day_index === dayIndex);
  const up = dayVotes.filter((v) => v.vote === "up").length;
  const down = dayVotes.filter((v) => v.vote === "down").length;
  return { cast: dayVotes.length, up, down };
}

Deno.serve(async (req: Request) => {
  const cors = handleCors(req);
  if (cors) return cors;

  const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SECRET_KEY = resolveSecretKey();

  if (!SUPABASE_URL || !SECRET_KEY) {
    return jsonResponse({ error: "Supabase credentials not configured" }, 500);
  }

  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;
  const userId = auth.userId;

  let body: {
    tripId?: string;
    action?: string;
    dayIndex?: number;
    reasons?: string[];
    expectedRebuildCount?: number;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const tripId = (body.tripId || "").trim();
  const action = (body.action || "").trim();
  if (!tripId || !action) {
    return jsonResponse({ error: "tripId and action are required" }, 400);
  }

  const admin = createAdminClient(SUPABASE_URL, SECRET_KEY);
  const encTripId = encodeURIComponent(tripId);

  try {
    // Parallelize the 4 independent DB reads into a single wave.
    const [memberships, trips, plans, votes] = await Promise.all([
      admin.get<{ user_id: string; role: string }[]>(
        `trip_members?trip_id=eq.${encTripId}&select=user_id,role`,
      ),
      admin.get<{ id: string; leader_id: string | null }[]>(
        `trips?id=eq.${encTripId}&select=id,leader_id`,
      ),
      admin.get<PlanRow[]>(`trip_plans?trip_id=eq.${encTripId}&select=*`),
      admin.get<VoteRow[]>(
        `trip_day_votes?trip_id=eq.${encTripId}&select=user_id,day_index,vote,reasons`,
      ),
    ]);

    const isMember = memberships.some((m) => m.user_id === userId);
    if (!isMember) {
      return jsonResponse({ error: "You are not a member of this trip." }, 403);
    }

    const trip = trips[0];
    if (!trip) return jsonResponse({ error: "Trip not found." }, 404);

    const plan = plans[0];
    if (!plan || !plan.candidate_pois?.days) {
      return jsonResponse({ error: "This trip has no group plan yet." }, 404);
    }

    const memberCount = memberships.length;
    const needed = MAJORITY(memberCount);

    if (action === "confirm") {
      if (trip.leader_id !== userId) {
        return jsonResponse(
          { error: "Only the trip creator can confirm the plan." },
          403,
        );
      }
      if (plan.status === "confirmed") {
        return jsonResponse({ tripId, status: "confirmed", already: true });
      }
      if (plan.status !== "ready") {
        return jsonResponse({ error: "The plan is not ready to confirm." }, 409);
      }

      const unapproved: number[] = [];
      for (const day of plan.candidate_pois.days) {
        const { cast, up, down } = tallyDay(votes, day.day_index);
        if (!(cast >= needed && up > down)) unapproved.push(day.day_index);
      }
      if (unapproved.length > 0) {
        return jsonResponse(
          {
            error:
              "Every day needs a majority thumbs-up before the plan can be confirmed.",
            unapproved,
          },
          409,
        );
      }

      const profiles = await admin.get<{ username: string }[]>(
        `profiles?id=eq.${encodeURIComponent(userId)}&select=username`,
      );
      const confirmedBy = profiles[0]?.username || "The trip creator";
      const now = new Date().toISOString();

      // Single atomic PATCH on trip_plans (merges status + validated_plan update).
      const confirmPatch: Record<string, unknown> = {
        status: "confirmed",
        confirmed_at: now,
        confirmed_by: confirmedBy,
      };
      if (plan.validated_plan) {
        confirmPatch.validated_plan = {
          ...plan.validated_plan,
          confirmed_at: now,
          confirmed_by: confirmedBy,
        };
      }

      await admin.patch(`trip_plans?trip_id=eq.${encTripId}`, confirmPatch);

      return jsonResponse({
        tripId,
        status: "confirmed",
        confirmed_by: confirmedBy,
      });
    }

    if (action === "rebuild-day") {
      const dayIndex = Number(body.dayIndex);
      if (!Number.isInteger(dayIndex) || dayIndex < 0) {
        return jsonResponse({ error: "dayIndex is required." }, 400);
      }
      if (plan.status !== "ready") {
        return jsonResponse(
          { error: "Voting is closed; the plan can no longer be rebuilt." },
          409,
        );
      }

      const day = plan.candidate_pois.days.find((d) => d.day_index === dayIndex);
      if (!day) {
        return jsonResponse({ error: "That day does not exist in the plan." }, 404);
      }

      const meta = plan.rebuilds?.[String(dayIndex)] ?? { count: 0 };
      const expected = Number(body.expectedRebuildCount);
      if (Number.isInteger(expected) && meta.count !== expected) {
        return jsonResponse({
          tripId,
          status: "stale",
          rebuilds: plan.rebuilds ?? {},
        });
      }
      if (meta.count >= MAX_DAY_REBUILDS) {
        return jsonResponse(
          {
            error: `This day has been rebuilt ${MAX_DAY_REBUILDS} times — the group can settle it manually now.`,
            cap: true,
          },
          409,
        );
      }

      const { cast, up, down } = tallyDay(votes, dayIndex);
      if (!(cast >= needed && down > up)) {
        return jsonResponse(
          { error: "The group has not asked for a rebuild of this day.", stale: true },
          409,
        );
      }
      if (!GEMINI_API_KEY) {
        return jsonResponse({ error: "GEMINI_API_KEY not configured" }, 500);
      }

      const reasons = Array.isArray(body.reasons)
        ? body.reasons
            .filter((r): r is string => typeof r === "string")
            .map((r) => r.trim())
            .filter(Boolean)
            .slice(0, 8)
        : [];

      const pool: PlanStop[] = [
        ...day.stops,
        ...(plan.candidate_pois.unassigned || []),
      ];
      const poolByCardId = new Map(pool.map((stop) => [stop.card_id, stop]));

      const systemInstruction = `You are the Itinerary Agent rebuilding ONE day of an existing group itinerary after the group voted it down.

You receive the group profile, the current day, the candidate places (the day's own stops plus spare places), and the reasons members gave for rejecting the day.

Rules:
- Use ONLY card_id values from the candidate places. Never invent a place or id.
- 2-6 stops, returning fewer than the current day's count when a rejection reason says it was too packed.
- Directly address the rejection reasons: swap out stops that caused them and pull in candidates that fix them.
- Keep the group's shared priorities in mind; do not add places a member strongly avoided.
- "title" is a short human name for the rebuilt day (3-6 words).
- "why" is one short sentence tying the stop to the group profile or the reasons. No times, no distances.
- Return valid JSON only.`;

      const prompt = `GroupProfile:${compactJson(plan.group_profile ?? {})}
CurrentDay:${compactJson(day)}
Candidates:${compactJson(pool.map((s) => ({ card_id: s.card_id, name: s.name, category: s.category, area: s.area })))}
Reasons:${compactJson(reasons)}
Rebuild the day now and return the JSON object.`;

      const geminiResult = await callGemini({
        apiKey: GEMINI_API_KEY,
        systemInstruction,
        prompt,
        temperature: 0.4,
        maxOutputTokens: 2048,
        responseSchema: REBUILD_DAY_SCHEMA,
        logPrefix: "[plan-actions]",
      });

      let parsed: { title?: unknown; stops?: unknown };
      try {
        parsed = JSON.parse(stripJsonFence(geminiResult.text));
      } catch {
        return jsonResponse(
          { error: "The Itinerary Agent returned invalid JSON. Try again." },
          502,
        );
      }

      const rawStops = Array.isArray(parsed.stops)
        ? (parsed.stops as Record<string, unknown>[])
        : [];
      const newStops: PlanStop[] = [];
      const usedIds = new Set<string>();
      for (const rawStop of rawStops) {
        const cardId = typeof rawStop.card_id === "string" ? rawStop.card_id : "";
        if (!cardId || usedIds.has(cardId)) continue;
        const stop = poolByCardId.get(cardId);
        if (!stop) continue;
        usedIds.add(cardId);
        newStops.push({
          ...stop,
          why: typeof rawStop.why === "string" ? rawStop.why.slice(0, 240) : stop.why,
        });
        if (newStops.length >= 6) break;
      }

      if (newStops.length < 2) {
        const spare = [...(plan.candidate_pois.unassigned || []), ...day.stops]
          .filter((stop) => !usedIds.has(stop.card_id))
          .sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
        for (const stop of spare) {
          if (newStops.length >= 2) break;
          usedIds.add(stop.card_id);
          newStops.push({
            ...stop,
            why: "Keeps the rebuilt day workable while the agents retry the rest.",
          });
        }
      }

      if (newStops.length < 2) {
        console.error(
          `[plan-actions] rebuild-day too thin for day ${dayIndex}. model stops:`,
          JSON.stringify(rawStops).slice(0, 400),
        );
        return jsonResponse(
          { error: "The rebuilt day came back too thin. Try again." },
          502,
        );
      }

      const rebuiltTitle =
        typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title.trim()
          : day.title;
      const changed = newStops.map((s) => s.name);

      const mergeFor = (fresh: PlanRow) => {
        const freshDay = fresh.candidate_pois?.days?.find(
          (d) => d.day_index === dayIndex,
        );
        if (!freshDay) return null;
        const displaced = freshDay.stops.filter((s) => !usedIds.has(s.card_id));
        const nextUnassigned = [
          ...(fresh.candidate_pois?.unassigned || []).filter(
            (s) => !usedIds.has(s.card_id),
          ),
          ...displaced.map((s) => ({
            ...s,
            t: null,
            end: null,
            leg: null,
            late: false,
          })),
        ];
        const nextDays = (fresh.candidate_pois?.days || []).map((d) =>
          d.day_index === dayIndex
            ? { ...d, title: rebuiltTitle, stops: newStops }
            : d,
        );
        const freshMeta = fresh.rebuilds?.[String(dayIndex)] ?? { count: 0 };
        const rebuilds = {
          ...(fresh.rebuilds ?? {}),
          [String(dayIndex)]: {
            count: freshMeta.count + 1,
            reasons,
            at: new Date().toISOString(),
            changed,
          },
        };
        return { nextDays, nextUnassigned, rebuilds };
      };

      let saved = false;
      let latest: PlanRow = plan;
      for (let attempt = 0; attempt < 3 && !saved; attempt++) {
        if (attempt > 0) {
          const rows = await admin.get<PlanRow[]>(
            `trip_plans?trip_id=eq.${encTripId}&select=*`,
          );
          if (!rows[0]) break;
          latest = rows[0];
        }

        const freshMeta = latest.rebuilds?.[String(dayIndex)] ?? { count: 0 };
        if (freshMeta.count !== meta.count) {
          return jsonResponse({
            tripId,
            status: "stale",
            rebuilds: latest.rebuilds ?? {},
          });
        }

        const merged = mergeFor(latest);
        if (!merged) {
          return jsonResponse(
            { error: "That day no longer exists in the plan." },
            409,
          );
        }

        saved = await admin.patchIfUnchanged(
          `trip_plans?trip_id=eq.${encTripId}&updated_at=eq.${encodeURIComponent(latest.updated_at)}`,
          {
            status: "ready",
            candidate_pois: {
              days: merged.nextDays,
              unassigned: merged.nextUnassigned,
            },
            validated_plan: null,
            rebuilds: merged.rebuilds,
          },
        );
      }

      if (!saved) {
        return jsonResponse(
          {
            tripId,
            status: "stale",
            error: "The plan changed while rebuilding. Try again.",
          },
          409,
        );
      }

      await admin.remove(
        `trip_day_votes?trip_id=eq.${encTripId}&day_index=eq.${dayIndex}`,
      );

      return jsonResponse({
        tripId,
        status: "rebuilt",
        day_index: dayIndex,
        rebuild_count: meta.count + 1,
        reasons,
        changed,
      });
    }

    return jsonResponse({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    console.error("[plan-actions] unexpected error:", err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});
