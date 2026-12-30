<script setup lang="ts">
import { searchPlaces } from "~/services/placesAutocomplete";
import { getTripMembers } from "~/services/tripService";
import { getPreferenceSummary } from "~/services/preference";
import {
  callPlanAction,
  createSuggestion,
  dismissReveal,
  getPlanSuggestions,
  getTripDayVotes,
  isDayApproved,
  isDayRejected,
  isRevealDismissed,
  isSuggestionPassed,
  majorityNeeded,
  revealStats,
  saveDayVote,
  setSuggestionStatus,
  subscribePlanSuggestions,
  subscribeTripDayVotes,
  voteOnSuggestion,
  votesForDay,
} from "~/services/planCollaboration";
import { parseTripDate } from "~/utils/date";
import type { ScheduledStopItem } from "~/components/plan/DayTimeline.vue";
import type { PlanSuggestionItem } from "~/components/plan/SuggestionsPanel.vue";

// Lazy-loaded ONLY when the user opts into the interactive WebGL map.
const PlanMapInteractive = defineAsyncComponent(
  () => import("~/components/plan/PlanMapInteractive.client.vue")
);

const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CATEGORY_LABELS: Record<string, string> = {
  food: "Food",
  culture: "Attractions",
  nature: "Nature",
  shopping: "Shopping",
  nightlife: "Nightlife",
  wellness: "Wellness",
};
const MAX_DAY_REBUILDS = 3;

const authStore = useAuthStore();
const tripStore = useTripStore();
const planStore = usePlanStore();

const profile = computed(() => authStore.profile);
const tripId = computed(() => tripStore.tripId);
const dest = computed(() => tripStore.dest);
const startDate = computed(() => tripStore.startDate);
const endDate = computed(() => tripStore.endDate);

const plan = computed(() => planStore.plan);
const phase = computed(() => planStore.phase);
const planError = computed(() => planStore.error);

const showInteractiveMap = ref(false);
const selectedTab = ref<string>("day");
const busy = ref(false);
const members = ref<any[]>([]);
const dayVotes = ref<any[]>([]);
const suggestions = ref<PlanSuggestionItem[]>([]);
const revealDismissed = ref(true);
const ownSummaryExists = ref(false);

// Undo bar for stop removal
const undoState = ref<{
  dayIndex: number;
  stop: any;
  previousStops: any[];
} | null>(null);
let undoTimer: ReturnType<typeof setTimeout> | null = null;

// Place search drawer (Add / Replace)
const placeSheetAction = ref<{ type: "add" | "replace"; stop?: ScheduledStopItem } | null>(null);
const placeQuery = ref("");
const placeResults = ref<any[]>([]);
const placeLoading = ref(false);
const placeError = ref("");
let searchDebounce: ReturnType<typeof setTimeout> | null = null;

// Downvote reasons drawer
const voteSheetDayIndex = ref<number | null>(null);
const voteReasons = ref<string[]>([]);
const voteFree = ref("");

// Confirm plan state
const confirmBusy = ref(false);
const confirmError = ref("");

// Post-confirm suggestion drawer
const suggestStep = ref<null | "type" | "add" | "remove" | "replace-old" | "replace-search">(null);
const suggestOld = ref<ScheduledStopItem | null>(null);
const suggestBusy = ref(false);

// Dynamic PDF export state
const pdfBusy = ref(false);
const pdfProgress = ref("");
const pdfError = ref("");

const rebuildingKeys = new Set<string>();
const applyingSuggestionIds = new Set<string>();

function dayLabel(d: any) {
  const date = parseTripDate(d?.date);
  if (!date) return `Day ${(d?.day_index ?? 0) + 1}`;
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const dayOfMonth = String(date.getDate()).padStart(2, "0");
  return `${month}.${dayOfMonth} ${DAYS_SHORT[date.getDay()]}`;
}

function shortDate(value?: string | null) {
  const date = parseTripDate(value);
  if (!date) return "";
  return `${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
}

function shortDestination(value?: string) {
  return (value || "Your trip").split(",")[0].trim();
}

function categoryLabel(category?: string) {
  return (category && CATEGORY_LABELS[category]) || "Attractions";
}

function balancePercent(level: string) {
  if (level === "high") return 100;
  if (level === "low") return 28;
  return 60;
}

const validated = computed(() => plan.value?.validated_plan || null);
const days = computed<any[]>(() => validated.value?.days || []);
const groupProfile = computed(() => plan.value?.group_profile || null);
const planStatus = computed(() => plan.value?.status || null);
const stats = computed(() => revealStats(plan.value));
const isLeader = computed(() =>
  members.value.some((m) => m.userId === profile.value?.id && m.role === "leader")
);
const memberCount = computed(() => members.value.length || 1);
const votingOpen = computed(() => planStatus.value === "ready" && Boolean(validated.value));
const confirmed = computed(() => planStatus.value === "confirmed");
const approvedCount = computed(
  () => days.value.filter((d) => isDayApproved(dayVotes.value, d.day_index, memberCount.value)).length
);
const allDaysApproved = computed(
  () => days.value.length > 0 && approvedCount.value === days.value.length
);

function rebuildInfo(dayIndex: number) {
  return plan.value?.rebuilds?.[String(dayIndex)] || null;
}

function rebuildCount(dayIndex: number) {
  return rebuildInfo(dayIndex)?.count || 0;
}

function canEditDay(dayIndex: number) {
  return !confirmed.value && isLeader.value && rebuildCount(dayIndex) >= MAX_DAY_REBUILDS;
}

const safeDayIndex = computed(() =>
  Math.min(tripStore.activeDayIndex, Math.max(0, days.value.length - 1))
);
const day = computed(() => days.value[safeDayIndex.value] || null);
const currentDayEditable = computed(() =>
  day.value ? canEditDay(day.value.day_index) : false
);
const canSwitchTransport = computed(() => !confirmed.value && isLeader.value);
const unassigned = computed<any[]>(() => validated.value?.unassigned || []);

const activeTab = computed({
  get() {
    return selectedTab.value === "day" ? `day-${safeDayIndex.value}` : selectedTab.value;
  },
  set(val: string) {
    selectedTab.value = val;
    if (val.startsWith("day-")) {
      const idx = Number(val.replace("day-", ""));
      if (Number.isFinite(idx)) {
        tripStore.setActiveDayIndex(idx);
      }
    }
  },
});

const tabItems = computed(() => [
  { label: "Summary", value: "summary" },
  ...days.value.map((d, index) => ({
    label: dayLabel(d),
    value: `day-${index}`,
  })),
  { label: "Ideas", value: "ideas" },
]);

const reasonChips = computed(() => {
  const balance = groupProfile.value?.recommended_balance || {};
  const chips = ["Too packed", "Too much downtime"];
  if (balance.food && balance.food !== "low") chips.push("Want more food stops");
  if (balance.culture && balance.culture !== "low") chips.push("Want more landmarks");
  if (balance.nature && balance.nature !== "low") chips.push("More nature please");
  if (balance.nightlife && balance.nightlife !== "low") chips.push("More nightlife");
  chips.push("Too much walking");
  const conflict = groupProfile.value?.group_conflicts?.[0];
  if (conflict?.topic) chips.push(`Sort out: ${conflict.topic}`);
  return [...new Set(chips)].slice(0, 8);
});

const currentDaySuggestions = computed(() =>
  day.value
    ? suggestions.value.filter((s) => s.day_index === day.value.day_index)
    : []
);

// Load plan & members when tripId changes
watch(
  tripId,
  async (id, _old, onCleanup) => {
    revealDismissed.value = isRevealDismissed(id);
    if (!id) {
      members.value = [];
      dayVotes.value = [];
      suggestions.value = [];
      return;
    }

    let active = true;
    planStore.loadPlan(id);

    getTripMembers(id).then((list) => {
      if (active) members.value = list;
    });

    const loadCollab = async () => {
      const [votes, nextSuggestions] = await Promise.all([
        getTripDayVotes(id),
        getPlanSuggestions(id),
      ]);
      if (!active) return;
      dayVotes.value = votes;
      suggestions.value = nextSuggestions;
    };

    loadCollab();
    const unsubVotes = subscribeTripDayVotes(id, loadCollab);
    const unsubSuggestions = subscribePlanSuggestions(id, loadCollab);

    onCleanup(() => {
      active = false;
      unsubVotes();
      unsubSuggestions();
    });
  },
  { immediate: true }
);

// Check whether user has a preference summary
watch(
  [tripId, dest],
  ([id, d], _old, onCleanup) => {
    if (!id && !d) return;
    let active = true;
    getPreferenceSummary({ tripId: id, destination: d })
      .then((row) => {
        if (active) ownSummaryExists.value = Boolean(row);
      })
      .catch(() => {
        if (active) ownSummaryExists.value = false;
      });
    onCleanup(() => {
      active = false;
    });
  },
  { immediate: true }
);

// Auto-rebuild day on majority thumbs-down
watch(
  [votingOpen, tripId, days, dayVotes, memberCount, () => plan.value?.rebuilds],
  () => {
    if (!votingOpen.value || !tripId.value || days.value.length === 0) return;
    for (const planDay of days.value) {
      const index = planDay.day_index;
      const count = rebuildCount(index);
      if (count >= MAX_DAY_REBUILDS) continue;
      if (!isDayRejected(dayVotes.value, index, memberCount.value)) continue;
      const key = `${index}:${count}`;
      if (rebuildingKeys.has(key)) continue;
      rebuildingKeys.add(key);

      const reasons = [
        ...new Set(
          votesForDay(dayVotes.value, index)
            .filter((v: any) => v.vote === "down")
            .flatMap((v: any) => v.reasons || [])
        ),
      ];

      callPlanAction({
        tripId: tripId.value,
        action: "rebuild-day",
        dayIndex: index,
        reasons,
        expectedRebuildCount: count,
      })
        .catch((err: any) => console.warn("Day rebuild skipped:", err?.message || err))
        .finally(() => rebuildingKeys.delete(key));
    }
  }
);

async function applyStops(
  dayIndex: number,
  stops: any[],
  opts: { keepOrder?: boolean; nextUnassigned?: any[]; dayOverride?: any } = {}
) {
  const targetDay = opts.dayOverride || day.value;
  if (!targetDay || !validated.value || !tripId.value) return;
  busy.value = true;
  try {
    const rebuilt = await planStore.rerouteDay({
      day: targetDay,
      stops,
      keepOrder: opts.keepOrder ?? true,
    });
    const nextDays = validated.value.days.map((d: any) =>
      d.day_index === dayIndex ? rebuilt : d
    );
    await planStore.saveValidatedPlan(tripId.value, {
      ...validated.value,
      days: nextDays,
      unassigned: opts.nextUnassigned ?? validated.value.unassigned,
    });
  } finally {
    busy.value = false;
  }
}

async function applySuggestion(suggestion: PlanSuggestionItem) {
  const targetDay = days.value.find((d) => d.day_index === suggestion.day_index);
  if (!targetDay || !validated.value) return;
  const payload = suggestion.payload || {};

  if (suggestion.type === "add") {
    const stop = payload.stop;
    if (!stop || !stop.card_id) return;
    if (targetDay.stops.some((s: any) => s.card_id === stop.card_id)) return;
    const placed = {
      ...stop,
      id: stop.card_id,
      t: null,
      end: null,
      leg: null,
      late: false,
      lunch: false,
    };
    await applyStops(suggestion.day_index, [...targetDay.stops, placed], {
      keepOrder: true,
      dayOverride: targetDay,
      nextUnassigned: (validated.value.unassigned || []).filter(
        (s: any) => s.card_id !== stop.card_id
      ),
    });
  } else if (suggestion.type === "remove") {
    const id = payload.stop_id;
    await applyStops(
      suggestion.day_index,
      targetDay.stops.filter((s: any) => s.id !== id && s.card_id !== id),
      { keepOrder: true, dayOverride: targetDay }
    );
  } else if (suggestion.type === "replace") {
    const place = payload.place;
    if (!place) return;
    const oldId = payload.old_id;
    const placed = {
      ...place,
      id: place.id || `user-${crypto.randomUUID().slice(0, 8)}`,
      t: null,
      end: null,
      leg: null,
      late: false,
      lunch: false,
    };
    await applyStops(
      suggestion.day_index,
      targetDay.stops.map((s: any) =>
        s.id === oldId || s.card_id === oldId ? placed : s
      ),
      { keepOrder: true, dayOverride: targetDay }
    );
  }

  await setSuggestionStatus(suggestion.id, "applied");
}

// Auto-apply passed suggestions after confirmation
watch([confirmed, validated, suggestions, memberCount], () => {
  if (!confirmed.value || !validated.value || suggestions.value.length === 0) return;
  const passed = suggestions.value.find(
    (s) => s.status === "open" && isSuggestionPassed(s, memberCount.value)
  );
  if (!passed || applyingSuggestionIds.has(passed.id)) return;
  applyingSuggestionIds.add(passed.id);
  busy.value = true;
  applySuggestion(passed)
    .catch((err: any) => console.warn("Could not apply suggestion:", err?.message || err))
    .finally(() => {
      applyingSuggestionIds.delete(passed.id);
      busy.value = false;
    });
});

function setUndoWithTimer(nextUndo: { dayIndex: number; stop: any; previousStops: any[] }) {
  if (undoTimer) clearTimeout(undoTimer);
  undoState.value = nextUndo;
  undoTimer = setTimeout(() => {
    undoState.value = null;
  }, 6000);
}

onScopeDispose(() => {
  if (undoTimer) clearTimeout(undoTimer);
  if (searchDebounce) clearTimeout(searchDebounce);
});

async function castVote(dayIndex: number, vote: "up" | "down", reasons: string[] = []) {
  if (!tripId.value || !profile.value?.id || confirmed.value) return;
  try {
    await saveDayVote({
      tripId: tripId.value,
      userId: profile.value.id,
      dayIndex,
      vote,
      reasons,
    });
  } catch (err: any) {
    console.warn("Could not save vote:", err?.message || err);
  }
}

function openDownVote(dayIndex: number) {
  voteSheetDayIndex.value = dayIndex;
  voteReasons.value = [];
  voteFree.value = "";
}

function toggleVoteReason(reason: string) {
  if (voteReasons.value.includes(reason)) {
    voteReasons.value = voteReasons.value.filter((r) => r !== reason);
  } else {
    voteReasons.value = [...voteReasons.value, reason];
  }
}

async function submitDownVote() {
  if (voteSheetDayIndex.value === null) return;
  const reasons = [...voteReasons.value];
  if (voteFree.value.trim()) reasons.push(voteFree.value.trim());
  await castVote(voteSheetDayIndex.value, "down", reasons);
  voteSheetDayIndex.value = null;
}

async function confirmPlan() {
  if (!tripId.value || !validated.value) return;
  confirmBusy.value = true;
  confirmError.value = "";
  try {
    await callPlanAction({ tripId: tripId.value, action: "confirm" });
  } catch (err: any) {
    confirmError.value = err?.message || "Could not confirm the plan.";
  } finally {
    confirmBusy.value = false;
  }
}

async function submitSuggestionVote(suggestion: PlanSuggestionItem, vote: "up" | "down") {
  if (!profile.value?.id) return;
  try {
    await voteOnSuggestion({
      suggestionId: suggestion.id,
      userId: profile.value.id,
      vote,
    });
  } catch (err: any) {
    console.warn("Could not save suggestion vote:", err?.message || err);
  }
}

async function submitSuggestion(type: "add" | "remove" | "replace", payload: Record<string, any>) {
  if (!tripId.value || !profile.value?.id || !day.value) return;
  suggestBusy.value = true;
  try {
    await createSuggestion({
      tripId: tripId.value,
      userId: profile.value.id,
      dayIndex: day.value.day_index,
      type,
      payload,
    });
    suggestStep.value = null;
    suggestOld.value = null;
  } catch (err: any) {
    console.warn("Could not create suggestion:", err?.message || err);
  } finally {
    suggestBusy.value = false;
  }
}

function handleEditStop(action: "earlier" | "later" | "replace" | "remove", stop: ScheduledStopItem) {
  if (!currentDayEditable.value || !day.value) return;
  const index = day.value.stops.findIndex((s: any) => s.id === stop.id);
  if (index < 0) return;

  if (action === "remove") {
    const removed = day.value.stops[index];
    const nextStops = day.value.stops.filter((s: any) => s.id !== stop.id);
    setUndoWithTimer({
      dayIndex: day.value.day_index,
      stop: removed,
      previousStops: day.value.stops,
    });
    applyStops(day.value.day_index, nextStops, {
      keepOrder: true,
      nextUnassigned: [...unassigned.value, { ...removed, leg: null, t: null, end: null }],
    });
    return;
  }

  if (action === "earlier" || action === "later") {
    const target = index + (action === "earlier" ? -1 : 1);
    if (target < 0 || target >= day.value.stops.length) return;
    const nextStops = [...day.value.stops];
    const [moved] = nextStops.splice(index, 1);
    nextStops.splice(target, 0, moved);
    applyStops(day.value.day_index, nextStops, { keepOrder: true });
    return;
  }

  if (action === "replace") {
    placeSheetAction.value = { type: "replace", stop };
  }
}

function handleUndoRemove() {
  if (!undoState.value) return;
  const snapshot = undoState.value;
  const undoDay = days.value.find((d) => d.day_index === snapshot.dayIndex);
  applyStops(snapshot.dayIndex, snapshot.previousStops, {
    keepOrder: true,
    dayOverride: undoDay,
    nextUnassigned: unassigned.value.filter((s) => s.card_id !== snapshot.stop.card_id),
  });
  undoState.value = null;
}

function addIdeaToDay(stop: any) {
  if (!day.value || !validated.value || !currentDayEditable.value) return;
  const placed = {
    ...stop,
    id: stop.card_id || stop.id,
    t: null,
    end: null,
    leg: null,
    late: false,
    lunch: false,
  };
  applyStops(day.value.day_index, [...day.value.stops, placed], {
    keepOrder: true,
    nextUnassigned: unassigned.value.filter((s) => s.card_id !== stop.card_id),
  });
}

function setTransportMode(mode: "walking" | "driving") {
  if (!day.value || !validated.value || day.value.transport_mode === mode || !canSwitchTransport.value || busy.value) {
    return;
  }
  applyStops(day.value.day_index, day.value.stops, {
    keepOrder: true,
    dayOverride: { ...day.value, transport_mode: mode },
  });
}

function handlePlaceSearch(value: string) {
  placeQuery.value = value;
  placeError.value = "";
  if (searchDebounce) clearTimeout(searchDebounce);
  if (value.trim().length < 2) {
    placeResults.value = [];
    return;
  }
  searchDebounce = setTimeout(async () => {
    placeLoading.value = true;
    try {
      placeResults.value = await searchPlaces(value);
    } catch (err: any) {
      placeError.value = err?.message || "Search failed";
      placeResults.value = [];
    } finally {
      placeLoading.value = false;
    }
  }, 350);
}

async function applyPlace(place: any) {
  if (!day.value) return;

  const buildStop = () => ({
    id: `user-${place.placeId}-${crypto.randomUUID().slice(0, 8)}`,
    card_id: `user-${place.placeId}`,
    name: place.mainText,
    area: place.secondaryText || "Custom location",
    category: "culture",
    description: place.description || "Added by you.",
    img: place.mapImageUrl || "",
    lat: place.lat ?? null,
    lng: place.lng ?? null,
    estimatedDuration: null,
    rating: null,
    why: "Added by the group.",
  });

  if (suggestStep.value === "replace-search" && suggestOld.value) {
    const stop = buildStop();
    placeQuery.value = "";
    placeResults.value = [];
    await submitSuggestion("replace", {
      old_id: suggestOld.value.id || suggestOld.value.card_id,
      old_name: suggestOld.value.name,
      place: stop,
    });
    suggestOld.value = null;
    return;
  }

  if (!currentDayEditable.value) return;

  const replacing = placeSheetAction.value?.type === "replace";
  const oldStop = placeSheetAction.value?.stop;
  const stop = buildStop();

  placeSheetAction.value = null;
  placeQuery.value = "";
  placeResults.value = [];

  const nextStops = replacing && oldStop
    ? day.value.stops.map((s: any) => (s.id === oldStop.id ? stop : s))
    : [...day.value.stops, stop];

  await applyStops(day.value.day_index, nextStops, { keepOrder: true });
}

function handleDismissReveal() {
  if (tripId.value) dismissReveal(tripId.value);
  revealDismissed.value = true;
}

/**
 * Dynamic PDF export: jsPDF + PDF layout engine are loaded strictly on click.
 */
async function downloadItineraryPDF() {
  if (!validated.value || pdfBusy.value) return;
  pdfBusy.value = true;
  pdfError.value = "";
  pdfProgress.value = "Preparing PDF builder…";
  try {
    const { buildItineraryPdf } = await import("~/lib/pdf");
    const { doc, filename, skipped } = await buildItineraryPdf({
      trip: {
        destination: dest.value,
        start_date: startDate.value,
        end_date: endDate.value,
      },
      plan: plan.value,
      members: members.value,
      destination: dest.value,
      onProgress: (done: number, total: number) => {
        pdfProgress.value =
          done < total ? `Building your PDF… ${done} of ${total}` : "Almost there…";
      },
    });
    doc.save(filename);
    pdfProgress.value =
      skipped > 0
        ? `Saved ${filename}. ${skipped} image${skipped === 1 ? "" : "s"} could not be loaded.`
        : `Saved ${filename}.`;
  } catch (err) {
    console.error("Could not build the itinerary PDF:", err);
    pdfError.value = "Could not build the PDF. Please try again.";
  } finally {
    pdfBusy.value = false;
  }
}

const placeDrawerOpen = computed({
  get: () => Boolean(placeSheetAction.value),
  set: (v: boolean) => {
    if (!v) {
      placeSheetAction.value = null;
      placeQuery.value = "";
      placeResults.value = [];
    }
  },
});

const voteDrawerOpen = computed({
  get: () => voteSheetDayIndex.value !== null,
  set: (v: boolean) => {
    if (!v) voteSheetDayIndex.value = null;
  },
});

const suggestDrawerOpen = computed({
  get: () => Boolean(suggestStep.value),
  set: (v: boolean) => {
    if (!v) {
      suggestStep.value = null;
      suggestOld.value = null;
      placeQuery.value = "";
      placeResults.value = [];
    }
  },
});
</script>

<template>
  <section class="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 space-y-5">
    <!-- Top Header -->
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <div class="eyebrow">
          {{ days.length ? `${days.length} day${days.length === 1 ? "" : "s"} · shared plan` : "shared plan" }}
        </div>
        <h1 class="h-display mt-1 text-3xl text-[var(--fg)]">
          {{ shortDestination(dest) }}
        </h1>
      </div>

      <UButton
        v-if="confirmed"
        size="sm"
        variant="outline"
        color="neutral"
        icon="i-ph-file-pdf"
        :loading="pdfBusy"
        :disabled="pdfBusy"
        @click="downloadItineraryPDF"
      >
        {{ pdfBusy ? "Building…" : "Save as PDF" }}
      </UButton>
    </header>

    <!-- Non-ready / Empty / Loading / Error states -->
    <div v-if="!validated" class="surface-card p-8 text-center">
      <template v-if="phase === 'planning' || phase === 'loading'">
        <UIcon name="i-ph-circle-notch" class="mx-auto size-8 animate-spin text-[var(--muted)]" />
        <h2 class="mt-3 text-lg font-bold text-[var(--fg)]">Reading the group's swipes…</h2>
        <p class="mt-1.5 text-sm text-[var(--muted)] max-w-md mx-auto">
          The Group Planner is comparing summaries and finding the compromises.
        </p>
      </template>

      <template v-else-if="phase === 'scheduling'">
        <UIcon name="i-ph-circle-notch" class="mx-auto size-8 animate-spin text-[var(--muted)]" />
        <h2 class="mt-3 text-lg font-bold text-[var(--fg)]">Plotting the route…</h2>
        <p class="mt-1.5 text-sm text-[var(--muted)] max-w-md mx-auto">
          Mapbox is ordering each day and the scheduler is setting the times.
        </p>
      </template>

      <template v-else-if="phase === 'error'">
        <UIcon name="i-ph-warning-circle" class="mx-auto size-8 text-[var(--nom)]" />
        <h2 class="mt-3 text-lg font-bold text-[var(--fg)]">We couldn't finish the plan</h2>
        <p class="mt-1.5 text-sm text-[var(--muted)] max-w-md mx-auto">{{ planError }}</p>
        <div class="mt-5">
          <UButton
            v-if="isLeader && tripId"
            color="primary"
            @click="planStore.startPlan({ tripId, force: true })"
          >
            Try again
          </UButton>
          <p v-else class="text-xs text-[var(--muted)]">
            The trip creator can retry the build.
          </p>
        </div>
      </template>

      <template v-else>
        <UIcon name="i-ph-compass" class="mx-auto size-8 text-[var(--muted)]" />
        <h2 class="mt-3 text-lg font-bold text-[var(--fg)]">The plan isn't built yet</h2>
        <p class="mt-1.5 text-sm text-[var(--muted)] max-w-md mx-auto">
          <template v-if="isLeader">
            When enough of the group has finished swiping, build one shared itinerary from their summaries. You can build with whoever is ready.
          </template>
          <template v-else>
            The trip creator builds the shared itinerary once the group has finished swiping. You'll see it here the moment it's ready.
          </template>
        </p>
        <div class="mt-5">
          <UButton
            v-if="isLeader && tripId"
            color="primary"
            icon="i-ph-sparkle"
            @click="planStore.startPlan({ tripId })"
          >
            Build the group plan
          </UButton>
          <p v-else class="text-xs text-[var(--muted)]">
            Only the trip creator can start the build.
          </p>
        </div>
      </template>
    </div>

    <!-- Validated Plan Content -->
    <template v-else>
      <!-- Group Intelligence Reveal Card (shown once per trip) -->
      <section
        v-if="stats && stats.travellers > 0 && !revealDismissed"
        aria-label="Group analysis"
        class="surface-card relative p-5 border-[var(--accent)]/40"
      >
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-ph-x"
          aria-label="Dismiss"
          class="absolute top-3 right-3"
          @click="handleDismissReveal"
        />
        <div class="flex items-center gap-1.5 eyebrow text-[var(--accent-deep)]">
          <UIcon name="i-ph-sparkle-fill" class="size-3.5" />
          <span>Group intelligence</span>
        </div>
        <h2 class="mt-1.5 text-xl font-extrabold text-[var(--fg)]">
          We analysed everyone's preferences.
        </h2>
        <div class="mt-4 grid grid-cols-3 gap-3 text-center">
          <div class="rounded-[14px] bg-[var(--surface-2)] p-3 border border-[var(--border)]">
            <div class="text-2xl font-extrabold tabular-nums text-[var(--fg)]">{{ stats.travellers }}</div>
            <div class="text-xs text-[var(--muted)]">
              {{ stats.travellers === 1 ? "traveller" : "travellers" }}
            </div>
          </div>
          <div class="rounded-[14px] bg-[var(--surface-2)] p-3 border border-[var(--border)]">
            <div class="text-2xl font-extrabold tabular-nums text-[var(--fg)]">{{ stats.preferences }}</div>
            <div class="text-xs text-[var(--muted)]">preferences</div>
          </div>
          <div class="rounded-[14px] bg-[var(--surface-2)] p-3 border border-[var(--border)]">
            <div class="text-2xl font-extrabold tabular-nums text-[var(--fg)]">{{ stats.shared }}</div>
            <div class="text-xs text-[var(--muted)]">
              {{ stats.shared === 1 ? "shared priority" : "shared priorities" }}
            </div>
          </div>
        </div>
        <div class="mt-4 flex items-center justify-between gap-3">
          <span class="text-xs text-[var(--muted)]">Your group plan is ready.</span>
          <UButton size="sm" color="primary" @click="handleDismissReveal">
            See the plan
          </UButton>
        </div>
      </section>

      <!-- Static-First Map Preview OR Lazy Interactive Mapbox -->
      <PlanMapPreview
        v-if="!showInteractiveMap"
        :day="day"
        :destination="dest"
        @explore="showInteractiveMap = true"
      />
      <PlanMapInteractive
        v-if="showInteractiveMap"
        :day="day"
        @close="showInteractiveMap = false"
      />

      <!-- Main Itinerary Sheet -->
      <div class="surface-card p-4 sm:p-6 space-y-5">
        <!-- Sheet Header & Crew Avatars -->
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 class="text-xl font-extrabold tracking-tight text-[var(--fg)]">
              {{ shortDestination(dest) }} {{ days.length }}-Day City Highlights
            </h2>
            <div class="mt-1 flex items-center gap-1.5 text-xs font-medium text-[var(--muted)]">
              <UIcon name="i-ph-calendar-blank-bold" class="size-4" />
              <span class="tabular-nums">
                {{ shortDate(days[0]?.date) }}–{{ shortDate(days[days.length - 1]?.date) }} ·
                {{ days.length }} Day{{ days.length === 1 ? "" : "s" }}
              </span>
            </div>
          </div>

          <div class="flex items-center gap-2.5">
            <UButton
              v-if="ownSummaryExists"
              size="xs"
              variant="outline"
              color="neutral"
              to="/style"
            >
              See my summary
            </UButton>

            <div class="flex items-center -space-x-1.5">
              <span
                v-for="member in members.slice(0, 3)"
                :key="member.userId"
                class="inline-flex size-7 items-center justify-center rounded-full border-2 border-[var(--surface)] text-xs font-bold text-white"
                :style="{ background: member.avatarColor || '#F19A6A' }"
                :title="member.username"
              >
                {{ (member.username || "?").slice(0, 1).toUpperCase() }}
              </span>
              <UButton
                size="xs"
                variant="outline"
                color="neutral"
                icon="i-ph-plus-bold"
                aria-label="Invite members"
                class="rounded-full"
                to="/group"
              />
            </div>
          </div>
        </div>

        <!-- Tabs: Summary | Day 1..N | Ideas -->
        <UTabs
          v-model="activeTab"
          :items="tabItems"
          :content="false"
          variant="pill"
          size="sm"
          class="w-full overflow-x-auto"
        />

        <!-- SUMMARY TAB -->
        <div v-if="activeTab === 'summary'" class="space-y-4">
          <PlanWhyThisPlan :rationale="plan?.rationale" />

          <div
            v-if="groupProfile?.group_priorities?.length"
            class="rounded-[18px] border border-[var(--border)] bg-[var(--surface-2)] p-4"
          >
            <div class="text-sm font-bold text-[var(--fg)]">What the group agrees on</div>
            <div class="mt-2.5 flex flex-wrap gap-1.5">
              <UBadge
                v-for="item in groupProfile.group_priorities"
                :key="item"
                color="primary"
                variant="subtle"
              >
                {{ item }}
              </UBadge>
            </div>
          </div>

          <div
            v-if="groupProfile?.recommended_balance"
            class="rounded-[18px] border border-[var(--border)] bg-[var(--surface-2)] p-4"
          >
            <div class="text-sm font-bold text-[var(--fg)]">Balance</div>
            <div class="mt-3 space-y-2.5">
              <div
                v-for="(level, category) in groupProfile.recommended_balance"
                :key="category"
                class="grid grid-cols-[100px_1fr_56px] items-center gap-3 text-xs"
              >
                <span class="font-medium text-[var(--fg)]">{{ categoryLabel(String(category)) }}</span>
                <UProgress :model-value="balancePercent(String(level))" size="sm" color="primary" />
                <span class="text-right capitalize text-[var(--muted)]">{{ level }}</span>
              </div>
            </div>
          </div>

          <div class="rounded-[18px] border border-[var(--border)] bg-[var(--surface-2)] p-4">
            <div class="text-sm font-bold text-[var(--fg)]">Where the group split</div>
            <div v-if="groupProfile?.group_conflicts?.length" class="mt-3 space-y-2.5">
              <div
                v-for="(conflict, idx) in groupProfile.group_conflicts"
                :key="idx"
                class="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-3 text-xs"
              >
                <div class="font-bold text-[var(--fg)]">{{ conflict.topic }}</div>
                <div class="mt-1 flex flex-wrap items-center gap-1.5 text-[var(--muted)]">
                  <span>{{ (conflict.members_a || []).join(", ") }}</span>
                  <UBadge size="xs" color="neutral" variant="subtle">vs</UBadge>
                  <span>{{ (conflict.members_b || []).join(", ") }}</span>
                </div>
                <div class="mt-1.5 text-[var(--fg)]">{{ conflict.resolution }}</div>
              </div>
            </div>
            <p v-else class="mt-2 text-sm text-[var(--muted)]">
              No real clashes this trip — the group's swipes point the same way.
            </p>
          </div>

          <div
            v-if="groupProfile?.hard_constraints?.length"
            class="rounded-[18px] border border-[var(--border)] bg-[var(--surface-2)] p-4"
          >
            <div class="text-sm font-bold text-[var(--fg)]">Constraints we planned around</div>
            <ul class="mt-2 space-y-1 pl-4 text-sm text-[var(--fg)] list-disc marker:text-[var(--muted)]">
              <li v-for="item in groupProfile.hard_constraints" :key="item">{{ item }}</li>
            </ul>
          </div>
        </div>

        <!-- DAY TAB -->
        <div v-else-if="activeTab.startsWith('day-') && day" class="space-y-4">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div class="eyebrow">{{ dayLabel(day) }}</div>
              <h3 class="mt-0.5 text-lg font-bold text-[var(--fg)]">{{ day.title }}</h3>
              <p
                v-if="plan?.rationale?.days?.[String(day.day_index)]"
                class="mt-1 text-xs leading-relaxed text-[var(--muted)]"
              >
                {{ plan.rationale.days[String(day.day_index)] }}
              </p>
            </div>

            <!-- Walk / Drive mode toggle -->
            <div
              class="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface-2)] p-1"
              role="group"
              aria-label="Transport mode"
            >
              <UButton
                size="xs"
                :variant="day.transport_mode === 'walking' ? 'solid' : 'ghost'"
                :color="day.transport_mode === 'walking' ? 'primary' : 'neutral'"
                icon="i-ph-person-simple-walk"
                :disabled="!canSwitchTransport || busy"
                :title="
                  canSwitchTransport
                    ? 'Route this day on foot'
                    : 'Only the trip creator can change the transport mode'
                "
                @click="setTransportMode('walking')"
              >
                Walk
              </UButton>
              <UButton
                size="xs"
                :variant="day.transport_mode === 'driving' ? 'solid' : 'ghost'"
                :color="day.transport_mode === 'driving' ? 'primary' : 'neutral'"
                icon="i-ph-car"
                :disabled="!canSwitchTransport || busy"
                :title="
                  canSwitchTransport
                    ? 'Route this day by car'
                    : 'Only the trip creator can change the transport mode'
                "
                @click="setTransportMode('driving')"
              >
                Drive
              </UButton>
            </div>
          </div>

          <PlanRebuildBanner
            :info="rebuildInfo(day.day_index)"
            :cap-reached="rebuildCount(day.day_index) >= MAX_DAY_REBUILDS"
            :is-leader="isLeader"
            :credit="plan?.confirmed_by"
            :limit="MAX_DAY_REBUILDS"
          />

          <PlanDayVoteBar
            :day-index="day.day_index"
            :votes="dayVotes"
            :members="members"
            :my-id="profile?.id"
            :disabled="confirmed"
            @vote-up="(idx) => castVote(idx, 'up')"
            @vote-down="openDownVote"
          />

          <PlanDayTimeline
            :stops="day.stops || []"
            :transport-mode="day.transport_mode"
            :editable="currentDayEditable"
            :overflow="Boolean(day.overflow)"
            :end-time="day.endTime"
            :busy="busy"
            @edit="handleEditStop"
            @add-stop="placeSheetAction = { type: 'add' }"
          />

          <PlanSuggestionsPanel
            v-if="confirmed"
            :suggestions="currentDaySuggestions"
            :members="members"
            :my-id="profile?.id"
            :busy="busy"
            @suggest="suggestStep = 'type'"
            @vote="submitSuggestionVote"
          />
        </div>

        <!-- IDEAS TAB -->
        <div v-else-if="activeTab === 'ideas'" class="space-y-3">
          <p class="text-sm text-[var(--muted)]">
            <template v-if="confirmed">
              Places the group liked that didn't make the itinerary. Suggest one for
              {{ day ? dayLabel(day) : "a day" }} and the group votes on it.
            </template>
            <template v-else>
              Places the group liked that didn't make the itinerary. They join the plan when the group votes a day's rebuild.
            </template>
          </p>

          <p v-if="unassigned.length === 0" class="text-sm text-[var(--muted)] italic">
            Every strong candidate made the plan.
          </p>

          <div
            v-for="stop in unassigned"
            :key="stop.card_id || stop.id"
            class="flex items-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--surface-2)] p-3"
          >
            <img
              v-if="stop.img"
              :src="stop.img"
              :alt="stop.name"
              referrerpolicy="no-referrer"
              loading="lazy"
              class="size-14 shrink-0 rounded-[12px] object-cover bg-[var(--bg-alt)] photo-frame"
            />
            <div class="min-w-0 flex-1">
              <div class="eyebrow">{{ categoryLabel(stop.category) }}</div>
              <div class="text-sm font-bold text-[var(--fg)] truncate">{{ stop.name }}</div>
              <div class="text-xs text-[var(--muted)] truncate">{{ stop.area }}</div>
            </div>
            <UButton
              v-if="confirmed"
              size="xs"
              variant="outline"
              color="neutral"
              :disabled="suggestBusy"
              @click="submitSuggestion('add', { stop })"
            >
              Suggest
            </UButton>
            <UButton
              v-else-if="currentDayEditable"
              size="xs"
              variant="outline"
              color="neutral"
              :disabled="busy"
              @click="addIdeaToDay(stop)"
            >
              Add
            </UButton>
          </div>
        </div>

        <!-- Confirmation Footer -->
        <div class="border-t border-[var(--border)] pt-4 space-y-2.5">
          <template v-if="confirmed">
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[var(--gerund)]">
              <span class="flex items-center gap-1.5">
                <UIcon name="i-ph-seal-check-fill" class="size-4" />
                Confirmed by {{ plan?.confirmed_by || validated.confirmed_by || "the group" }} ·
                {{
                  new Date(plan?.confirmed_at || validated.confirmed_at || Date.now()).toLocaleDateString()
                }}
              </span>
              <span v-if="pdfProgress" class="text-[var(--muted)]">{{ pdfProgress }}</span>
            </div>
            <UAlert v-if="pdfError" color="error" variant="subtle" :description="pdfError" />
          </template>

          <template v-else>
            <div class="text-xs font-medium text-[var(--muted)] tabular-nums">
              {{ approvedCount }} of {{ days.length }}
              {{ days.length === 1 ? "day" : "days" }} approved · needs at least
              {{ majorityNeeded(memberCount) }} of {{ memberCount }} to vote
            </div>
            <UButton
              v-if="isLeader"
              block
              color="primary"
              :loading="confirmBusy"
              :disabled="!allDaysApproved || confirmBusy || days.length === 0"
              @click="confirmPlan"
            >
              {{ confirmBusy ? "Closing voting…" : "Close voting & confirm plan" }}
            </UButton>
            <p v-else class="text-xs text-[var(--muted)]">
              Voting is open. The trip creator confirms once every day has a majority thumbs-up.
            </p>
            <UAlert v-if="confirmError" color="error" variant="subtle" :description="confirmError" />
          </template>
        </div>
      </div>

      <!-- Routing / Undo floating indicators -->
      <div
        v-if="busy"
        role="status"
        class="fixed bottom-20 left-1/2 z-40 -translate-x-1/2 rounded-full bg-[var(--fg)] px-4 py-2 text-xs font-semibold text-[var(--surface)] shadow-[var(--shadow-lift)] md:bottom-6"
      >
        Re-routing…
      </div>

      <div
        v-if="undoState"
        role="status"
        class="fixed bottom-20 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full bg-[var(--fg)] px-4 py-2 text-xs font-semibold text-[var(--surface)] shadow-[var(--shadow-lift)] md:bottom-6"
      >
        <span>{{ undoState.stop.name }} removed</span>
        <UButton size="xs" color="warning" variant="solid" @click="handleUndoRemove">
          Undo
        </UButton>
      </div>
    </template>

    <!-- Add / Replace Place Drawer -->
    <UDrawer v-model:open="placeDrawerOpen">
      <template #content>
        <div class="mx-auto w-full max-w-lg p-5 space-y-4">
          <div>
            <h3 class="text-lg font-bold text-[var(--fg)]">
              {{ placeSheetAction?.type === "replace" ? "Replace stop" : "Add a stop" }}
            </h3>
            <p class="mt-1 text-xs text-[var(--muted)]">
              Search Google Places. The route and times are recalculated with Mapbox after you choose.
            </p>
          </div>

          <UInput
            :model-value="placeQuery"
            placeholder="Search places…"
            icon="i-ph-magnifying-glass"
            autofocus
            @update:model-value="(val) => handlePlaceSearch(String(val))"
          />

          <UAlert v-if="placeError" color="error" variant="subtle" :description="placeError" />

          <div v-if="placeLoading" class="text-xs text-[var(--muted)]">Searching…</div>

          <div v-else-if="placeResults.length > 0" class="max-h-72 overflow-y-auto space-y-1.5">
            <button
              v-for="place in placeResults"
              :key="place.placeId"
              type="button"
              class="w-full rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-alt)] cursor-pointer"
              @click="applyPlace(place)"
            >
              <div class="text-sm font-semibold text-[var(--fg)]">{{ place.mainText }}</div>
              <div class="text-xs text-[var(--muted)]">{{ place.secondaryText }}</div>
            </button>
          </div>

          <div
            v-else-if="placeQuery.length >= 2 && !placeError"
            class="text-xs text-[var(--muted)]"
          >
            No results found
          </div>
        </div>
      </template>
    </UDrawer>

    <!-- Downvote Reasons Drawer -->
    <UDrawer v-model:open="voteDrawerOpen">
      <template #content>
        <div class="mx-auto w-full max-w-lg p-5 space-y-4">
          <div>
            <h3 class="text-lg font-bold text-[var(--fg)]">What's wrong with this day?</h3>
            <p class="mt-1 text-xs text-[var(--muted)]">
              Your reasons steer the rebuild — the Itinerary Agent swaps stops to fix what the group flags.
            </p>
          </div>

          <div class="flex flex-wrap gap-2">
            <UButton
              v-for="chip in reasonChips"
              :key="chip"
              size="xs"
              :variant="voteReasons.includes(chip) ? 'solid' : 'outline'"
              :color="voteReasons.includes(chip) ? 'primary' : 'neutral'"
              @click="toggleVoteReason(chip)"
            >
              {{ chip }}
            </UButton>
          </div>

          <UInput v-model="voteFree" placeholder="Add a note (optional)" />

          <div class="flex justify-end gap-2">
            <UButton variant="outline" color="neutral" @click="voteDrawerOpen = false">
              Cancel
            </UButton>
            <UButton color="primary" @click="submitDownVote">
              Send to the group planner
            </UButton>
          </div>
        </div>
      </template>
    </UDrawer>

    <!-- Post-Confirm Suggestion Drawer -->
    <UDrawer v-model:open="suggestDrawerOpen">
      <template #content>
        <div class="mx-auto w-full max-w-lg p-5 space-y-4">
          <template v-if="suggestStep === 'type'">
            <div>
              <h3 class="text-lg font-bold text-[var(--fg)]">Suggest a change</h3>
              <p class="mt-1 text-xs text-[var(--muted)]">
                The group votes. A majority applies the change and the route re-times itself.
              </p>
            </div>
            <div class="grid gap-2">
              <UButton block variant="outline" color="neutral" icon="i-ph-plus" @click="suggestStep = 'add'">
                Add a place
              </UButton>
              <UButton block variant="outline" color="neutral" icon="i-ph-trash" @click="suggestStep = 'remove'">
                Remove a place
              </UButton>
              <UButton block variant="outline" color="neutral" icon="i-ph-swap" @click="suggestStep = 'replace-old'">
                Replace a place
              </UButton>
            </div>
          </template>

          <template v-else-if="suggestStep === 'add'">
            <div>
              <h3 class="text-lg font-bold text-[var(--fg)]">
                Add a place to {{ day ? dayLabel(day) : "the day" }}
              </h3>
              <p class="mt-1 text-xs text-[var(--muted)]">
                Places the group liked that aren't in the plan yet.
              </p>
            </div>
            <p v-if="unassigned.length === 0" class="text-xs text-[var(--muted)]">
              No spare places left — try a search instead.
            </p>
            <div class="max-h-72 overflow-y-auto space-y-1.5">
              <button
                v-for="stop in unassigned"
                :key="stop.card_id || stop.id"
                type="button"
                class="w-full rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-left hover:bg-[var(--bg-alt)] cursor-pointer"
                :disabled="suggestBusy"
                @click="submitSuggestion('add', { stop })"
              >
                <div class="text-sm font-semibold text-[var(--fg)]">{{ stop.name }}</div>
                <div class="text-xs text-[var(--muted)]">{{ stop.area }}</div>
              </button>
            </div>
          </template>

          <template v-else-if="suggestStep === 'remove' && day">
            <h3 class="text-lg font-bold text-[var(--fg)]">
              Remove a place from {{ dayLabel(day) }}
            </h3>
            <div class="max-h-72 overflow-y-auto space-y-1.5">
              <button
                v-for="stop in day.stops"
                :key="stop.id"
                type="button"
                class="w-full rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-left hover:bg-[var(--bg-alt)] cursor-pointer"
                :disabled="suggestBusy"
                @click="submitSuggestion('remove', { stop_id: stop.id || stop.card_id, name: stop.name })"
              >
                <div class="text-sm font-semibold text-[var(--fg)]">{{ stop.name }}</div>
                <div class="text-xs text-[var(--muted)]">
                  {{ stop.t }} · {{ categoryLabel(stop.category) }}
                </div>
              </button>
            </div>
          </template>

          <template v-else-if="suggestStep === 'replace-old' && day">
            <h3 class="text-lg font-bold text-[var(--fg)]">Replace which place?</h3>
            <div class="max-h-72 overflow-y-auto space-y-1.5">
              <button
                v-for="stop in day.stops"
                :key="stop.id"
                type="button"
                class="w-full rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-left hover:bg-[var(--bg-alt)] cursor-pointer"
                @click="suggestOld = stop; suggestStep = 'replace-search'"
              >
                <div class="text-sm font-semibold text-[var(--fg)]">{{ stop.name }}</div>
                <div class="text-xs text-[var(--muted)]">
                  {{ stop.t }} · {{ categoryLabel(stop.category) }}
                </div>
              </button>
            </div>
          </template>

          <template v-else-if="suggestStep === 'replace-search'">
            <div>
              <h3 class="text-lg font-bold text-[var(--fg)]">Replace {{ suggestOld?.name }}</h3>
              <p class="mt-1 text-xs text-[var(--muted)]">
                Search Google Places for the swap. The group votes before it lands.
              </p>
            </div>
            <UInput
              :model-value="placeQuery"
              placeholder="Search places…"
              icon="i-ph-magnifying-glass"
              autofocus
              @update:model-value="(val) => handlePlaceSearch(String(val))"
            />
            <UAlert v-if="placeError" color="error" variant="subtle" :description="placeError" />
            <div v-if="placeLoading" class="text-xs text-[var(--muted)]">Searching…</div>
            <div v-else-if="placeResults.length > 0" class="max-h-64 overflow-y-auto space-y-1.5">
              <button
                v-for="place in placeResults"
                :key="place.placeId"
                type="button"
                class="w-full rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-left hover:bg-[var(--bg-alt)] cursor-pointer"
                @click="applyPlace(place)"
              >
                <div class="text-sm font-semibold text-[var(--fg)]">{{ place.mainText }}</div>
                <div class="text-xs text-[var(--muted)]">{{ place.secondaryText }}</div>
              </button>
            </div>
            <div
              v-else-if="placeQuery.length >= 2 && !placeError"
              class="text-xs text-[var(--muted)]"
            >
              No results found
            </div>
          </template>
        </div>
      </template>
    </UDrawer>
  </section>
</template>
