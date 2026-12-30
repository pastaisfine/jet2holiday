import { supabase } from "../lib/supabase";
import { getPublicEnv } from "../lib/runtimeEnv";
import { getDayRoute, optimizeDayRoute } from "./mapbox";
import { scheduleDay } from "../lib/scheduler";

let state = {
  tripId: null,
  phase: "idle",
  plan: null,
  error: null,
  scheduleProgress: null,
};

const listeners = new Set();
let channel = null;
let subscribedTripId = null;
let schedulePromise = null;
let scheduleTripId = null;
let repairPromise = null;
let repairTripId = null;

function emit(patch) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn(state));
}

export function subscribeGroupPlan(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getGroupPlanSnapshot() {
  return state;
}

export function resetGroupPlan() {
  if (channel) {
    supabase.removeChannel(channel);
    channel = null;
    subscribedTripId = null;
  }
  schedulePromise = null;
  scheduleTripId = null;
  repairPromise = null;
  repairTripId = null;
  state = { tripId: null, phase: "idle", plan: null, error: null, scheduleProgress: null };
  listeners.forEach((fn) => fn(state));
}

async function fetchPlanRow(tripId) {
  const { data, error } = await supabase
    .from("trip_plans")
    .select("*")
    .eq("trip_id", tripId)
    .maybeSingle();

  if (error) throw error;
  return data || null;
}

async function isCurrentUserTripLeader(tripId) {
  try {
    const [{ data: sessionData }, { data: trip }] = await Promise.all([
      supabase.auth.getSession(),
      supabase.from("trips").select("leader_id").eq("id", tripId).maybeSingle(),
    ]);
    const userId = sessionData?.session?.user?.id;
    if (!userId || !trip?.leader_id) return false;
    return trip.leader_id === userId;
  } catch {
    return false;
  }
}

function paceOf(plan) {
  const style = plan?.group_profile?.trip_style;
  if (style === "relaxed" || style === "fast-paced") {
    return style === "relaxed" ? "relaxed" : "fast";
  }
  return "balanced";
}

/**
 * Turns candidate days into a routed, timed plan.
 * - Uses single-call `optimizeDayRoute` (extracting order + geometry + legs from `trips[0]`)
 *   for 3+ stop days instead of making a redundant `directions/v5` call.
 * - Parallelizes all days with `Promise.all`.
 */
async function buildValidatedPlan(plan) {
  const candidate = plan?.candidate_pois;
  if (!candidate?.days) return null;

  const pace = paceOf(plan);

  const days = await Promise.all(
    candidate.days.map(async (day) => {
      const stops = Array.isArray(day.stops) ? day.stops : [];
      let ordered = stops;
      let route = null;

      if (stops.length >= 3) {
        const coords = stops.map((s) => ({ lat: s.lat, lng: s.lng }));
        const optimized = await optimizeDayRoute(coords, day.transport_mode);
        if (optimized) {
          ordered = optimized.order.map((index) => stops[index]);
          route = { geometry: optimized.geometry, legs: optimized.legs };
        } else {
          route = await getDayRoute(coords, day.transport_mode);
        }
      } else if (stops.length === 2) {
        route = await getDayRoute(
          stops.map((s) => ({ lat: s.lat, lng: s.lng })),
          day.transport_mode
        );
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
        legs: route?.legs || [],
        transportMode: day.transport_mode,
        pace,
      });

      return {
        day_index: day.day_index,
        date: day.date,
        title: day.title,
        transport_mode: day.transport_mode,
        geometry: route?.geometry || null,
        startTime: schedule.startTime,
        endTime: schedule.endTime,
        totalMinutes: schedule.totalMinutes,
        travelMinutes: schedule.travelMinutes,
        overflow: schedule.overflow,
        stops: schedule.stops,
      };
    })
  );

  return {
    version: 1,
    generated_at: new Date().toISOString(),
    pace,
    days,
    unassigned: candidate.unassigned || [],
  };
}

async function persistValidatedPlan(tripId, validatedPlan) {
  const { error } = await supabase
    .from("trip_plans")
    .update({ validated_plan: validatedPlan })
    .eq("trip_id", tripId);

  if (error) throw error;
}

async function repairGeometry(plan) {
  const days = plan?.validated_plan?.days;
  if (!Array.isArray(days)) return false;

  const routable = days.filter((d) => !d.geometry && Array.isArray(d.stops) && d.stops.length >= 2);
  if (routable.length === 0) return false;

  const results = await Promise.all(
    routable.map(async (day) => {
      const route = await getDayRoute(
        day.stops.map((s) => ({ lat: s.lat, lng: s.lng })),
        day.transport_mode
      );
      return route?.geometry ? [day.day_index, route.geometry] : null;
    })
  );
  const routed = results.filter(Boolean);
  if (routed.length === 0) return false;

  const fresh = await fetchPlanRow(plan.trip_id);
  const freshDays = fresh?.validated_plan?.days;
  if (!Array.isArray(freshDays)) return false;

  const byIndex = new Map(routed);
  const nextDays = freshDays.map((day) => {
    const geometry = byIndex.get(day.day_index);
    return geometry && !day.geometry ? { ...day, geometry } : day;
  });

  if (nextDays.every((day, i) => day === freshDays[i])) return false;

  await persistValidatedPlan(plan.trip_id, { ...fresh.validated_plan, days: nextDays });
  return true;
}

function handleIncomingRow(row) {
  if (!row || row.trip_id !== state.tripId) return;

  emit({ plan: row });

  if (row.status === "pending") {
    emit({ phase: "planning", error: null });
    return;
  }

  if (row.status === "failed") {
    emit({ phase: "error", error: row.error_message || "Plan generation failed." });
    return;
  }

  if (row.status === "ready" && row.candidate_pois && !row.validated_plan) {
    // Prevent the N-client Mapbox stampede: only the trip leader executes the
    // client-side scheduling fallback if the server didn't already populate
    // `validated_plan`. Non-leaders stay in "scheduling" and receive the
    // persisted result via Realtime.
    runSchedulerIfLeader(row);
    return;
  }

  if ((row.status === "ready" || row.status === "confirmed") && row.validated_plan) {
    emit({ phase: "ready", error: null, scheduleProgress: null });
    runRepairIfLeader(row);
  }
}

function ensureSubscription(tripId) {
  if (subscribedTripId === tripId && channel) return;

  if (channel) {
    const stale = channel;
    channel = null;
    subscribedTripId = null;
    supabase.removeChannel(stale);
  }
  subscribedTripId = tripId;

  channel = supabase
    .channel(`trip-plan-${tripId}-${Date.now()}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "trip_plans", filter: `trip_id=eq.${tripId}` },
      (payload) => {
        handleIncomingRow(payload.new || null);
      }
    )
    .subscribe();
}

function runSchedulerIfLeader(plan) {
  if (schedulePromise && scheduleTripId === plan.trip_id) return schedulePromise;

  emit({ phase: "scheduling", error: null, scheduleProgress: 0 });

  scheduleTripId = plan.trip_id;
  const promise = (async () => {
    const emitForTrip = (patch) => {
      if (state.tripId === plan.trip_id) emit(patch);
    };

    try {
      const isLeader = await isCurrentUserTripLeader(plan.trip_id);
      if (!isLeader) {
        // Non-leaders wait for Realtime to deliver the leader's persisted validated_plan.
        return;
      }

      const validated = await buildValidatedPlan(plan);
      if (!validated) throw new Error("The plan has no itinerary days to schedule.");

      emitForTrip({ scheduleProgress: validated.days.length });
      await persistValidatedPlan(plan.trip_id, validated);
      emitForTrip({
        phase: "ready",
        error: null,
        scheduleProgress: null,
        plan: { ...plan, validated_plan: validated },
      });
    } catch (err) {
      emitForTrip({
        phase: "error",
        error: err instanceof Error ? err.message : String(err),
        scheduleProgress: null,
      });
    } finally {
      if (schedulePromise === promise) {
        schedulePromise = null;
        scheduleTripId = null;
      }
    }
  })();

  schedulePromise = promise;
  return promise;
}

function runRepairIfLeader(plan) {
  if (repairPromise && repairTripId === plan.trip_id) return repairPromise;

  repairTripId = plan.trip_id;
  const promise = (async () => {
    try {
      const isLeader = await isCurrentUserTripLeader(plan.trip_id);
      if (!isLeader) return;
      await repairGeometry(plan);
    } catch (err) {
      console.warn("Route geometry backfill failed:", err?.message || err);
    } finally {
      if (repairPromise === promise) {
        repairPromise = null;
        repairTripId = null;
      }
    }
  })();

  repairPromise = promise;
  return promise;
}

export async function loadGroupPlan(tripId) {
  if (!tripId) return;

  emit({ tripId, phase: "loading", error: null });
  ensureSubscription(tripId);

  try {
    const plan = await fetchPlanRow(tripId);
    if (!plan) {
      emit({ plan: null, phase: "idle" });
      return;
    }

    emit({ plan });
    handleIncomingRow(plan);
  } catch (err) {
    emit({ phase: "error", error: err instanceof Error ? err.message : String(err) });
  }
}

export async function startGroupPlan({ tripId, force = false } = {}) {
  if (!tripId) return;

  ensureSubscription(tripId);
  emit({ tripId, phase: "planning", error: null, scheduleProgress: null });

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) {
    emit({ phase: "error", error: "Not signed in" });
    return;
  }

  try {
    const { groupPlannerUrl, supabaseAnonKey } = getPublicEnv();
    const res = await fetch(groupPlannerUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        apikey: supabaseAnonKey,
      },
      body: JSON.stringify({ tripId, force }),
    });

    const payload = await res.json().catch(() => ({}));

    if (!res.ok || payload.status === "failed") {
      emit({ phase: "error", error: payload.error || `Group planner failed (${res.status})` });
      return;
    }

    const plan = await fetchPlanRow(tripId);
    emit({ plan });

    if (plan) {
      handleIncomingRow(plan);
    } else if (payload.status === "pending") {
      emit({ phase: "planning" });
    }
  } catch (err) {
    emit({
      phase: "error",
      error: err instanceof Error ? err.message : "Could not reach the group planner.",
    });
  }
}

export async function regenerateGroupPlan(tripId) {
  return startGroupPlan({ tripId, force: true });
}

export async function rerouteDay({ day, stops, keepOrder = true }) {
  const coords = stops.map((s) => ({ lat: s.lat, lng: s.lng }));
  let ordered = stops;
  let route = null;

  if (!keepOrder && stops.length >= 3) {
    const optimized = await optimizeDayRoute(coords, day.transport_mode);
    if (optimized) {
      ordered = optimized.order.map((index) => stops[index]);
      route = { geometry: optimized.geometry, legs: optimized.legs };
    }
  }

  if (!route && ordered.length >= 2) {
    route = await getDayRoute(
      ordered.map((s) => ({ lat: s.lat, lng: s.lng })),
      day.transport_mode
    );
  }

  const schedule = scheduleDay({
    stops: ordered,
    legs: route?.legs || [],
    transportMode: day.transport_mode,
    pace: paceOf(state.plan),
  });

  return {
    ...day,
    geometry: route?.geometry || null,
    startTime: schedule.startTime,
    endTime: schedule.endTime,
    totalMinutes: schedule.totalMinutes,
    travelMinutes: schedule.travelMinutes,
    overflow: schedule.overflow,
    stops: schedule.stops,
  };
}

export async function saveValidatedPlan(tripId, validatedPlan) {
  await persistValidatedPlan(tripId, validatedPlan);
  emit({ plan: { ...state.plan, validated_plan: validatedPlan } });
}

export function getPlanDay(plan, dayIndex) {
  return plan?.validated_plan?.days?.find((d) => d.day_index === dayIndex) || null;
}
