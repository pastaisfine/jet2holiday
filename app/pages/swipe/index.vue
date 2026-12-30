<script setup lang="ts">
import type { Card } from "~/stores/deck";
import type { SwipeDirection } from "~/composables/useSwipeGesture";
import { CARD_DATA } from "~/data/cards";
import { normaliseStoredPreferences } from "~/lib/preferenceProfile";
import {
  addSwipedKey,
  buildSwipedKeys,
  partitionDeck,
  removeSwipedKey,
} from "~/lib/swipeDeck";
import {
  CLIENT_FAILURE,
  describeDeckFailure,
  isThinDestination,
} from "~/lib/deckFailure";
import {
  buildInviteLink,
  canNativeShare,
  shareInviteLink,
} from "~/lib/inviteLink";
import {
  shouldPromptForInvite,
  shouldRetireInvitePrompt,
} from "~/lib/invitePrompt";
import {
  analyzePreferences,
  clearPreferenceHandoff,
  getPreferenceSummary,
  readPreferenceHandoff,
  savePreferenceSummary,
  summaryCoversSwipes,
  writePreferenceHandoff,
} from "~/services/preference";
import {
  deleteSwipe,
  getTrip,
  getTripDeckId,
  getTripMembers,
  getUserSwipes,
  subscribeTripMembers,
} from "~/services/tripService";
import SwipeDeck from "~/components/swipe/SwipeDeck.vue";
import CardDetailDrawer from "~/components/swipe/CardDetailDrawer.vue";
import AddPlaceDrawer from "~/components/swipe/AddPlaceDrawer.vue";

const LISBON_FALLBACK = "Lisbon, Portugal";

const PREFERENCE_OPTIONS = {
  rhythm: ["Early start", "Balanced", "Relaxed mornings", "Flexible"],
  density: ["Packed", "Balanced", "Unstructured", "Flexible"],
  dining: ["Street food", "Cafes", "Quick service", "Fine dining", "Flexible"],
  foodBudget: ["Value-focused", "Balanced", "Food is a highlight", "Flexible"],
  dietary: [
    "None",
    "Vegetarian",
    "Vegan",
    "Halal",
    "Kosher",
    "Gluten-free",
    "Dairy-free",
    "Nut allergy",
    "Other",
  ],
} as const;

const PREFERENCE_GROUPS: Array<{
  key: "rhythm" | "density" | "dining" | "foodBudget";
  label: string;
}> = [
  { key: "rhythm", label: "Daily rhythm" },
  { key: "density", label: "Itinerary density" },
  { key: "dining", label: "Dining style" },
  { key: "foodBudget", label: "Food budgeting" },
];

const EMPTY_PREFERENCES = {
  rhythm: "",
  density: "",
  dietary: [] as string[],
  dining: "",
  foodBudget: "",
  note: "",
};

interface UndoEntry {
  card: Card;
  dir: SwipeDirection;
  id: string;
}

const authStore = useAuthStore();
const tripStore = useTripStore();
const deckStore = useDeckStore();
const supabase = useSupabase();

const preferenceId = computed(
  () => authStore.profile?.id || authStore.profile?.username || "guest"
);

const handoffScope = computed(() => ({
  userId: authStore.user?.id,
  tripId: tripStore.tripId,
  destination: tripStore.dest || LISBON_FALLBACK,
}));

const scopeKey = computed(
  () => `${handoffScope.value.userId || "anon"}::${handoffScope.value.tripId || ""}::${handoffScope.value.destination}`
);

// ── Swiped keys (hydrated from durable DB rows) ──
const swipedKeys = shallowRef<{ ids: Set<string>; names: Set<string> }>({
  ids: new Set(),
  names: new Set(),
});
let hydratedScope: string | null = null;

watch(
  [() => authStore.user?.id, () => tripStore.tripId, () => tripStore.dest],
  async ([userId, tripId, dest], _old, onCleanup) => {
    if (!userId) return;
    const scope = `${userId}::${tripId || ""}::${dest || LISBON_FALLBACK}`;
    if (hydratedScope === scope) return;
    hydratedScope = scope;

    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });

    try {
      const rows = await getUserSwipes({
        tripId,
        destination: dest || LISBON_FALLBACK,
      });
      if (cancelled) return;
      const list = (rows || []) as Array<{ direction: string; card_id?: string; card_name?: string }>;
      swipedKeys.value = buildSwipedKeys(list);
      deckStore.likes = list.filter((r) => r.direction === "like").length;
      deckStore.skips = list.filter((r) => r.direction === "skip").length;
      deckStore.idx = list.length;
    } catch (err: unknown) {
      console.warn("Could not load swipe progress:", (err as Error)?.message || err);
    }
  },
  { immediate: true }
);

// ── Preferences drawer state ──
const preferenceOpen = ref(false);
const preferences = ref(
  normaliseStoredPreferences({
    ...EMPTY_PREFERENCES,
    ...(tripStore.preferenceProfiles?.[preferenceId.value] as Record<string, unknown> | undefined),
  })
);

watch(
  [preferenceId, () => tripStore.preferenceProfiles],
  ([id, profiles]) => {
    const saved = profiles?.[id] as Record<string, unknown> | undefined;
    if (saved) {
      preferences.value = normaliseStoredPreferences({
        ...EMPTY_PREFERENCES,
        ...saved,
        dietary: (saved.dietary as string[]) || [],
      });
    }
  },
  { immediate: true }
);

onMounted(() => {
  if (typeof sessionStorage !== "undefined" && sessionStorage.getItem("edit-preferences") === "true") {
    sessionStorage.removeItem("edit-preferences");
    preferenceOpen.value = true;
  }
});

function toggleDietary(option: string) {
  const current = preferences.value.dietary || [];
  if (option === "None") {
    preferences.value = {
      ...preferences.value,
      dietary: current.includes("None") ? [] : ["None"],
    };
    return;
  }
  const withoutNone = current.filter((item: string) => item !== "None");
  preferences.value = {
    ...preferences.value,
    dietary: current.includes(option)
      ? withoutNone.filter((item: string) => item !== option)
      : [...withoutNone, option],
  };
}

function savePreferences() {
  tripStore.savePreferenceProfile(preferenceId.value, {
    ...preferences.value,
    completed: true,
  });
  preferenceOpen.value = false;
}

function skipPreferences() {
  tripStore.savePreferenceProfile(preferenceId.value, {
    ...preferences.value,
    completed: false,
    skipped: true,
  });
  preferenceOpen.value = false;
}

// ── Lock status (tri-state per trip) ──
const lockByTrip = ref<Record<string, string | null>>({});

watch(
  () => tripStore.tripId,
  async (tripId, _old, onCleanup) => {
    if (!tripId) return;
    let active = true;
    onCleanup(() => {
      active = false;
    });

    try {
      const { data } = await supabase
        .from("trips")
        .select("preferences_locked_at")
        .eq("id", tripId)
        .maybeSingle();
      if (active) {
        lockByTrip.value = {
          ...lockByTrip.value,
          [tripId]: data?.preferences_locked_at || null,
        };
      }
    } catch {
      if (active) {
        lockByTrip.value = {
          ...lockByTrip.value,
          [tripId]: lockByTrip.value[tripId] ?? null,
        };
      }
    }
  },
  { immediate: true }
);

const locked = computed(
  () => Boolean(tripStore.tripId) && Boolean(lockByTrip.value[tripStore.tripId!])
);
const lockKnown = computed(
  () => !tripStore.tripId || tripStore.tripId in lockByTrip.value
);

// ── Preference analysis state ──
const preferenceAnalysis = ref<{ scope: string | null; status: "idle" | "loading" | "success" | "error" }>({
  scope: null,
  status: "idle",
});
let preferenceAnalysisScope: string | null = null;
let pendingPersist: Promise<unknown> = Promise.resolve();

const handoff = computed(() => readPreferenceHandoff(handoffScope.value));

const summaryStatus = computed(() => {
  const status =
    preferenceAnalysis.value.scope === scopeKey.value
      ? preferenceAnalysis.value.status
      : "idle";
  if (status === "idle" && handoff.value) return "success";
  return status;
});

const durableSummary = ref<{ scope: string | null; exists: boolean | null }>({
  scope: null,
  exists: null,
});

watch(
  [locked, () => authStore.user?.id, handoff, scopeKey],
  async ([isLocked, userId, currentHandoff, currentScope], _old, onCleanup) => {
    if (!isLocked || !userId || currentHandoff) return;
    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });

    try {
      const row = await getPreferenceSummary({
        tripId: tripStore.tripId,
        destination: tripStore.dest || LISBON_FALLBACK,
      });
      if (!cancelled) {
        durableSummary.value = { scope: currentScope, exists: Boolean(row) };
      }
    } catch {
      if (!cancelled) {
        durableSummary.value = { scope: currentScope, exists: false };
      }
    }
  },
  { immediate: true }
);

const summaryExists = computed(() => {
  if (handoff.value) return true;
  return durableSummary.value.scope === scopeKey.value
    ? durableSummary.value.exists
    : null;
});

async function runPreferenceAnalysis({ force = false } = {}) {
  const scope = handoffScope.value;
  const key = scopeKey.value;
  const cached = readPreferenceHandoff(scope);

  const setStatus = (status: "idle" | "loading" | "success" | "error") => {
    if (preferenceAnalysisScope !== key) return;
    preferenceAnalysis.value = { scope: key, status };
  };

  if (force || !cached) {
    setStatus("loading");
  }

  try {
    await pendingPersist;

    const userId = authStore.user?.id;
    if (!userId) throw new Error("Not signed in");

    const destination = tripStore.dest || LISBON_FALLBACK;
    let query = supabase
      .from("swipes")
      .select("card_name, direction, category")
      .eq("user_id", userId);

    query = tripStore.tripId
      ? query.eq("trip_id", tripStore.tripId)
      : query.eq("destination", destination);

    const { data, error } = await query;
    if (error) throw error;

    const swipes = (data || []).map(
      (swipe: { card_name: string; direction: string; category?: string | null }) => ({
        card_name: swipe.card_name,
        direction: swipe.direction,
        category: swipe.category || null,
      })
    );

    if (!force) {
      if (summaryCoversSwipes(cached, swipes.length)) {
        setStatus("success");
        return;
      }

      try {
        const stored = await getPreferenceSummary({
          tripId: tripStore.tripId,
          destination,
        });
        if (summaryCoversSwipes(stored, swipes.length)) {
          setStatus("success");
          return;
        }
      } catch (lookupErr) {
        console.warn("[Preference Agent] Could not check stored summary:", lookupErr);
      }
    }

    setStatus("loading");

    const result = await analyzePreferences({
      profile: {
        username: authStore.profile?.username || "",
        rhythm: authStore.profile?.rhythm || "",
        density: authStore.profile?.density || "",
        dining: authStore.profile?.dining || "",
        foodBudget: authStore.profile?.foodBudget || "",
        dietary: authStore.profile?.dietary || [],
        preferenceNote: authStore.profile?.preferenceNote || "",
        travelStyle: authStore.profile?.travelStyle || "",
      },
      initialPreferences: preferences.value,
      destination,
      swipes,
    });

    writePreferenceHandoff({
      ...scope,
      summary: result.summary,
      metadata: result.metadata,
    });

    try {
      await savePreferenceSummary({
        summary: result.summary,
        metadata: result.metadata,
        tripId: tripStore.tripId,
        destination,
        expectedUserId: scope.userId,
      });
    } catch (saveErr) {
      console.error("[Preference Agent] Failed to persist summary:", saveErr);
    }

    setStatus("success");
  } catch (err) {
    console.error("[Preference Agent] Analysis failed:", err);
    if (preferenceAnalysisScope === key) {
      preferenceAnalysisScope = null;
    }
    setStatus("error");
  }
}

function retryAnalysis() {
  clearPreferenceHandoff(handoffScope.value);
  preferenceAnalysisScope = scopeKey.value;
  runPreferenceAnalysis({ force: true });
}

// ── Deck composition & streaming ingestion ──
const hardcodedIds = new Set((CARD_DATA as Card[]).map((c) => c.id));
const generatedCards = computed(() =>
  deckStore.addedCards.filter((c) => !hardcodedIds.has(c.id))
);

const isLisbon = computed(
  () => !tripStore.dest || tripStore.dest === LISBON_FALLBACK
);
const showFallbackDeck = computed(
  () => isLisbon.value || Boolean(tripStore.pipelineThinFallback)
);
const hasTripDates = computed(() =>
  Boolean(tripStore.startDate && tripStore.endDate)
);

const visibleCards = computed(() =>
  showFallbackDeck.value ? deckStore.allCards : generatedCards.value
);

const deckPartition = computed(() =>
  partitionDeck(visibleCards.value, swipedKeys.value)
);
const unswiped = computed(() => deckPartition.value.unswiped as Card[]);
const swipedCount = computed(() => deckPartition.value.swipedCount);
const total = computed(() => visibleCards.value.length);

const progressPercent = computed(() => {
  if (total.value <= 0) return 0;
  return Math.min(100, Math.round((swipedCount.value / total.value) * 100));
});

// Ingest streamed pipeline cards incrementally.
let ingestedCount = 0;
watch(
  () => deckStore.pipelineCards,
  (cards) => {
    if (cards.length < ingestedCount) {
      ingestedCount = 0;
    }
    if (cards.length <= ingestedCount) return;
    const fresh = cards.slice(ingestedCount);
    ingestedCount = cards.length;
    deckStore.appendGeneratedCards(fresh);
    if (!tripStore.pipelineCompleted) {
      tripStore.markPipelineCompleted(tripStore.dest || LISBON_FALLBACK);
    }
  },
  { immediate: true }
);

// Resume a linked deck from DB if this session hasn't started the pipeline yet.
let resumeAttempted = false;
watch(
  [() => tripStore.tripId, () => authStore.user?.id, () => deckStore.pipelinePhase],
  async ([tripId, userId, phase]) => {
    if (resumeAttempted || !tripId || !userId) return;
    if (phase !== "idle") return;
    if (deckStore.addedCards.length > 0) return;

    resumeAttempted = true;
    const linkedDeckId = await getTripDeckId(tripId);
    if (!linkedDeckId) return;

    const deckId =
      (await deckStore.startPipeline({
        destination: tripStore.dest || LISBON_FALLBACK,
        startDate: tripStore.startDate,
        endDate: tripStore.endDate,
        preferences: preferences.value || {},
        tripId,
      })) || linkedDeckId;

    tripStore.update({ cardsDeckId: deckId });
  },
  { immediate: true }
);

// Deck failure recovery & thin fallback banner.
watch(
  [
    () => tripStore.dest,
    () => tripStore.pipelineThinFallback,
    () => deckStore.pipelinePhase,
    () => deckStore.pipelineErrorCode,
    () => generatedCards.value.length,
  ],
  ([dest, thinFallback, phase, errorCode, genCount]) => {
    if (!dest || dest === LISBON_FALLBACK) return;

    if (thinFallback && genCount >= 2) {
      tripStore.update({
        pipelineThinFallback: false,
        pipelineFailureCode: null,
      });
      return;
    }

    const settled = phase === "done" || phase === "error";
    if (!thinFallback && settled && genCount < 2) {
      tripStore.update({
        pipelineThinFallback: true,
        pipelineFailureCode: errorCode || CLIENT_FAILURE.UNEXPLAINED_EMPTY,
      });
    }
  },
  { immediate: true }
);

async function retryDeckGeneration() {
  tripStore.update({
    pipelineThinFallback: false,
    pipelineFailureCode: null,
  });
  await deckStore.regeneratePipeline({
    destination: tripStore.dest || LISBON_FALLBACK,
    startDate: tripStore.startDate,
    endDate: tripStore.endDate,
    preferences: preferences.value || {},
    tripId: tripStore.tripId,
  });
}

// Trigger preference analysis automatically once the deck clears.
watch(
  [
    () => unswiped.value.length,
    total,
    () => deckStore.pipelinePhase,
    () => authStore.user?.id,
    lockKnown,
    locked,
    scopeKey,
  ],
  ([remaining, totalCards, phase, userId, isLockKnown, isLocked, key]) => {
    if (totalCards === 0) return;
    if (remaining > 0) return;
    if (phase === "generating") return;
    if (!userId) return;
    if (!isLockKnown || isLocked) return;
    if (preferenceAnalysisScope === key) return;

    preferenceAnalysisScope = key;
    runPreferenceAnalysis();
  },
  { immediate: true }
);

// ── Swipe persistence & Undo ──
const undoStack = ref<UndoEntry[]>([]);
const undoBusy = ref(false);
const undoEntry = computed(() =>
  undoStack.value.length > 0 ? undoStack.value[undoStack.value.length - 1] : null
);

async function persistSwipe(card: Card, dir: SwipeDirection, knownId: string | null = null) {
  const userId = authStore.user?.id;
  if (!userId || !card) return null;

  const row = {
    user_id: userId,
    card_id: String(card.id),
    card_name: card.name,
    category: card.category || null,
    destination: tripStore.dest || LISBON_FALLBACK,
    direction: dir === "yes" ? "like" : "skip",
    trip_id: tripStore.tripId || null,
  };

  const findExisting = () => {
    let query = supabase
      .from("swipes")
      .select("id")
      .eq("user_id", userId)
      .eq("card_id", String(card.id));

    query = tripStore.tripId
      ? query.eq("trip_id", tripStore.tripId)
      : query.is("trip_id", null).eq("destination", row.destination);

    return query.limit(1).maybeSingle();
  };

  try {
    const { data: existing, error: lookupErr } = await findExisting();
    if (lookupErr) throw lookupErr;

    if (existing) {
      const { error } = await supabase
        .from("swipes")
        .update(row)
        .eq("id", existing.id);
      if (error) throw error;
      return existing.id as string;
    }

    const id = knownId || crypto.randomUUID();
    const { error } = await supabase.from("swipes").insert({ ...row, id });

    if (error) {
      if (error.code === "23505") {
        const { data: conflict } = await findExisting();
        if (conflict?.id) {
          await supabase.from("swipes").update(row).eq("id", conflict.id);
          return conflict.id as string;
        }
      }
      throw error;
    }

    return id;
  } catch (err: unknown) {
    console.warn("Swipe persistence failed:", (err as Error)?.message || err);
    return knownId || null;
  }
}

function handleVerdict(dir: SwipeDirection, card: Card) {
  if (!card || locked.value) return;

  deckStore.swipeCard(dir);
  swipedKeys.value = addSwipedKey(swipedKeys.value, card);

  const swipeId = crypto.randomUUID();
  const settled = persistSwipe(card, dir, swipeId).then((id) => id || swipeId);
  pendingPersist = settled;

  undoStack.value = [...undoStack.value, { card, dir, id: swipeId }];
  undoBusy.value = false;

  settled.then((resolvedId) => {
    undoStack.value = undoStack.value.map((entry) =>
      entry.id === swipeId ? { ...entry, id: resolvedId } : entry
    );
  });
}

async function undoLastSwipe() {
  const entry = undoEntry.value;
  if (!entry || undoBusy.value || locked.value) return;

  undoBusy.value = true;
  try {
    await deleteSwipe(entry.id).catch(() => {});
    swipedKeys.value = removeSwipedKey(swipedKeys.value, entry.card);
    deckStore.unswipeCard(entry.dir);
    undoStack.value = undoStack.value.slice(0, -1);
  } finally {
    undoBusy.value = false;
  }
}

// ── Drawers (Detail & Add Place) ──
const detailOpen = ref(false);
const detailCard = ref<Card | null>(null);
const addPlaceOpen = ref(false);

function openDetail(card: Card) {
  detailCard.value = card;
  detailOpen.value = true;
}

function handleAddPlace(card: Card) {
  deckStore.appendCard(card);
}

// ── Invite crew prompt for lone leaders ──
const inviteOpen = ref(false);
const inviteCopied = ref(false);
const inviteLink = computed(() => buildInviteLink(tripStore.tripId));

function dismissInvite() {
  inviteOpen.value = false;
  tripStore.update({ invitePromptDismissed: true });
}

async function copyInvite() {
  if (!inviteLink.value) return;
  try {
    if (canNativeShare()) {
      await shareInviteLink(inviteLink.value);
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(inviteLink.value);
    }
    inviteCopied.value = true;
    setTimeout(() => {
      inviteCopied.value = false;
    }, 2200);
  } catch {
    // User cancelled native share or clipboard unavailable.
  }
}

watch(
  [() => tripStore.tripId, () => authStore.user?.id, () => tripStore.invitePromptDismissed],
  async ([tripId, userId, dismissed], _old, onCleanup) => {
    if (!tripId || !userId || dismissed) return;
    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });

    const [trip, members] = await Promise.all([
      getTrip(tripId),
      getTripMembers(tripId).catch(() => []),
    ]);
    if (cancelled) return;

    if (
      shouldPromptForInvite({
        tripId,
        userId,
        leaderId: trip?.leader_id,
        members,
        dismissed,
      })
    ) {
      inviteOpen.value = true;
    }
  },
  { immediate: true }
);

watch(
  [() => tripStore.tripId, () => authStore.user?.id],
  ([tripId, userId], _old, onCleanup) => {
    if (!tripId || !userId) return;
    const unsubscribe = subscribeTripMembers(tripId, async () => {
      const members = await getTripMembers(tripId).catch(() => []);
      if (shouldRetireInvitePrompt(members)) dismissInvite();
    });
    onCleanup(() => {
      try {
        unsubscribe?.();
      } catch {
        // Ignore teardown errors.
      }
    });
  },
  { immediate: true }
);

const keyboardEnabled = computed(
  () =>
    !locked.value &&
    unswiped.value.length > 0 &&
    !detailOpen.value &&
    !addPlaceOpen.value &&
    !preferenceOpen.value &&
    !inviteOpen.value
);
</script>

<template>
  <section class="mx-auto flex w-full max-w-2xl flex-col gap-4 px-5 pt-4 pb-10">
    <!-- Top bar: progress + history + add place -->
    <header class="flex flex-col gap-3">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div class="eyebrow">Swipe deck</div>
          <div class="mt-0.5 font-mono text-sm font-bold tabular-nums text-[var(--fg)]">
            {{ unswiped.length === 0 ? total : Math.min(swipedCount + 1, total) }}
            <span class="font-normal text-[var(--muted)]">of {{ total }} places</span>
          </div>
          <NuxtLink
            v-if="!hasTripDates"
            to="/setup/step1"
            class="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-deep)] hover:underline"
          >
            <span>Add your dates for a deck sized to your trip</span>
            <UIcon name="i-ph-arrow-right-bold" class="size-3" />
          </NuxtLink>
        </div>

        <div class="flex items-center gap-2">
          <UButton
            to="/swipe/history"
            color="neutral"
            variant="outline"
            size="sm"
            :disabled="swipedCount === 0"
            icon="i-ph-clock-counter-clockwise-bold"
            class="tabular-nums"
          >
            {{ deckStore.likes }} liked · {{ deckStore.skips }} skipped
          </UButton>

          <UButton
            v-if="!locked"
            color="neutral"
            variant="outline"
            size="sm"
            icon="i-ph-plus-bold"
            aria-label="Add a custom place"
            @click="addPlaceOpen = true"
          />
        </div>
      </div>

      <UProgress
        v-if="total > 0"
        :model-value="progressPercent"
        size="xs"
        color="primary"
      />
    </header>

    <!-- Deck failure / thin fallback banner -->
    <UAlert
      v-if="tripStore.pipelineThinFallback && tripStore.dest && tripStore.dest !== LISBON_FALLBACK"
      :color="isThinDestination(tripStore.pipelineFailureCode) ? 'warning' : 'error'"
      variant="subtle"
      icon="i-ph-info-bold"
      :description="describeDeckFailure(tripStore.pipelineFailureCode, tripStore.dest) || ''"
    >
      <template #actions>
        <UButton
          color="neutral"
          variant="outline"
          size="xs"
          icon="i-ph-arrows-clockwise-bold"
          @click="retryDeckGeneration"
        >
          Retry
        </UButton>
      </template>
    </UAlert>

    <!-- Locked state -->
    <div
      v-if="locked"
      class="surface-card mx-auto mt-4 flex w-full max-w-md flex-col items-center gap-3 p-7 text-center"
    >
      <div class="grid size-12 place-items-center rounded-full bg-[var(--bg-alt)] text-[var(--fg)]">
        <UIcon name="i-ph-lock-bold" class="size-6" />
      </div>
      <div class="eyebrow">Preferences locked</div>
      <h2 class="h-display text-2xl text-[var(--fg)]">
        The group plan is under way.
      </h2>
      <p class="text-sm leading-relaxed text-[var(--muted)]">
        The trip creator started the shared build, so swiping is closed for this trip.
        Your preferences stay exactly as you left them.
      </p>
      <div class="mt-2 flex w-full flex-col gap-2">
        <UButton to="/plan" color="primary" size="lg" block>
          View the group plan
        </UButton>
        <UButton
          v-if="summaryExists === true"
          to="/style"
          color="neutral"
          variant="outline"
          size="lg"
          block
        >
          See my summary
        </UButton>
      </div>
    </div>

    <!-- Generating skeleton (when no unswiped cards are ready yet) -->
    <div
      v-else-if="unswiped.length === 0 && deckStore.pipelinePhase === 'generating'"
      class="mx-auto mt-2 flex h-[460px] w-full max-w-[380px] flex-col justify-between rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[var(--shadow-lift)] sm:h-[510px]"
    >
      <div class="flex items-center gap-2">
        <UBadge color="neutral" variant="subtle" size="sm">Curating…</UBadge>
        <UBadge color="warning" variant="subtle" size="sm">Photos</UBadge>
      </div>

      <div class="flex flex-col items-center gap-3 text-center">
        <UIcon name="i-ph-spinner-gap-bold" class="size-8 animate-spin text-[var(--accent-deep)]" />
        <h2 class="h-display text-xl text-[var(--fg)]">
          {{
            deckStore.expectedCount > 0
              ? `Checking photos… ${deckStore.pipelineCards.length} of ${deckStore.expectedCount} ready`
              : "Curating spots with photos…"
          }}
        </h2>
        <p class="text-xs text-[var(--muted)]">
          {{ tripStore.dest ? `Finding places in ${tripStore.dest}` : "Checking photo availability" }}
        </p>
      </div>

      <div class="space-y-2">
        <div class="h-4 w-2/3 animate-pulse rounded-full bg-[var(--bg-alt)]" />
        <div class="h-3 w-1/2 animate-pulse rounded-full bg-[var(--bg-alt)]" />
      </div>
    </div>

    <!-- Deck cleared state -->
    <div
      v-else-if="unswiped.length === 0"
      class="surface-card mx-auto mt-4 flex w-full max-w-md flex-col items-center gap-3 p-7 text-center"
    >
      <div class="grid size-12 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--fg)]">
        <UIcon name="i-ph-sparkle-fill" class="size-6 text-[var(--accent-deep)]" />
      </div>
      <div class="eyebrow">Deck cleared</div>
      <h2 class="h-display text-2xl text-[var(--fg)]">
        That's a full opinion.
      </h2>
      <p class="text-sm leading-relaxed text-[var(--muted)]">
        {{ deckStore.likes }} likes and {{ deckStore.skips }} skips — every one is a weighted signal now, not just a tick box.
      </p>

      <div class="mt-2 flex w-full flex-col gap-2">
        <UButton
          to="/style"
          color="primary"
          size="lg"
          block
          :loading="summaryStatus === 'loading'"
          :disabled="summaryStatus !== 'success'"
          trailing-icon="i-ph-arrow-right-bold"
        >
          {{
            summaryStatus === "loading"
              ? "Analysing your choices…"
              : summaryStatus === "success"
                ? "See my summary"
                : "Preparing your summary…"
          }}
        </UButton>

        <UButton
          v-if="summaryStatus === 'success' || summaryStatus === 'error'"
          color="neutral"
          variant="outline"
          size="md"
          block
          icon="i-ph-arrows-clockwise-bold"
          @click="retryAnalysis"
        >
          Retry analysis
        </UButton>

        <UButton
          color="neutral"
          variant="ghost"
          size="md"
          block
          icon="i-ph-plus-bold"
          @click="addPlaceOpen = true"
        >
          Add another place to your deck
        </UButton>
      </div>
    </div>

    <!-- Active swipe deck -->
    <div v-else class="mt-1">
      <SwipeDeck
        :cards="unswiped"
        :disabled="locked"
        :can-undo="Boolean(undoEntry)"
        :undo-busy="undoBusy"
        :keyboard-enabled="keyboardEnabled"
        @verdict="handleVerdict"
        @detail="openDetail"
        @undo="undoLastSwipe"
      />
    </div>

    <!-- Undo status bar -->
    <div
      v-if="undoEntry && !locked"
      role="status"
      class="mx-auto flex w-full max-w-[380px] items-center justify-between gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs shadow-[var(--shadow)]"
    >
      <span class="truncate text-[var(--muted)]">
        <strong class="font-semibold text-[var(--fg)]">{{ undoEntry.card.name }}</strong>
        {{ undoEntry.dir === "yes" ? "kept" : "skipped" }}
      </span>
      <div class="flex shrink-0 items-center gap-2">
        <button
          type="button"
          class="font-semibold text-[var(--fg)] hover:underline disabled:opacity-50 cursor-pointer"
          :disabled="undoBusy"
          @click="undoLastSwipe"
        >
          {{ undoBusy ? "Undoing…" : "Undo" }}
        </button>
        <span class="text-[var(--border)]" aria-hidden="true">|</span>
        <NuxtLink to="/swipe/history" class="font-medium text-[var(--muted)] hover:text-[var(--fg)]">
          History
        </NuxtLink>
      </div>
    </div>

    <!-- Floating background pipeline status toast (when generating while swiping) -->
    <div
      v-if="(deckStore.pipelinePhase === 'generating' && unswiped.length > 0) || (deckStore.pipelineError && deckStore.pipelinePhase !== 'generating' && !tripStore.pipelineThinFallback)"
      role="status"
      class="fixed right-4 bottom-24 z-40 max-w-[260px] rounded-[16px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-xs shadow-[var(--shadow-lift)] md:bottom-6"
    >
      <template v-if="deckStore.pipelinePhase === 'generating'">
        <div class="flex items-center gap-2 font-semibold text-[var(--fg)]">
          <UIcon name="i-ph-spinner-gap-bold" class="size-3.5 shrink-0 animate-spin text-[var(--accent-deep)]" />
          <span>
            {{
              deckStore.expectedCount > 0
                ? `Finding photos… ${deckStore.pipelineCards.length}/${deckStore.expectedCount}`
                : `Curating ${tripStore.dest || LISBON_FALLBACK}…`
            }}
          </span>
        </div>
        <NuxtLink
          to="/profile"
          class="mt-1 inline-flex items-center gap-1 font-semibold text-[var(--accent-deep)] hover:underline"
        >
          Manage trip →
        </NuxtLink>
      </template>

      <div v-else-if="deckStore.pipelineError" class="text-[var(--nom)]">
        {{ describeDeckFailure(deckStore.pipelineErrorCode, tripStore.dest) }}
      </div>
    </div>

    <!-- Place detail drawer -->
    <CardDetailDrawer v-model:open="detailOpen" :card="detailCard" />

    <!-- Add custom place drawer -->
    <AddPlaceDrawer v-model:open="addPlaceOpen" @add="handleAddPlace" />

    <!-- Edit preferences drawer -->
    <UDrawer
      v-model:open="preferenceOpen"
      title="Your trip rhythm"
      description="A few light preferences help us shape your recommendations."
    >
      <template #content>
        <div class="mx-auto w-full max-w-lg overflow-y-auto px-5 pt-4 pb-8">
          <div class="eyebrow">Before you swipe</div>
          <h3 class="h-display mt-1 text-2xl text-[var(--fg)]">Your trip rhythm</h3>
          <p class="mt-1 text-sm text-[var(--muted)]">
            A few light preferences help us shape your recommendations later. You can skip this for now.
          </p>

          <div class="mt-5 space-y-4">
            <div v-for="group in PREFERENCE_GROUPS" :key="group.key">
              <div class="mb-2 text-xs font-semibold text-[var(--fg)]">{{ group.label }}</div>
              <div class="flex flex-wrap gap-2">
                <button
                  v-for="option in PREFERENCE_OPTIONS[group.key]"
                  :key="option"
                  type="button"
                  class="rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
                  :class="
                    preferences[group.key] === option
                      ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--surface)]'
                      : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg)] hover:border-[var(--fg)]'
                  "
                  @click="preferences = { ...preferences, [group.key]: option }"
                >
                  {{ option }}
                </button>
              </div>
            </div>

            <div>
              <div class="mb-2 text-xs font-semibold text-[var(--fg)]">Dietary restrictions</div>
              <div class="flex flex-wrap gap-2">
                <button
                  v-for="option in PREFERENCE_OPTIONS.dietary"
                  :key="option"
                  type="button"
                  class="rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
                  :class="
                    (preferences.dietary || []).includes(option)
                      ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--surface)]'
                      : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--fg)] hover:border-[var(--fg)]'
                  "
                  @click="toggleDietary(option)"
                >
                  {{ option }}
                </button>
              </div>
            </div>

            <UInput
              :model-value="preferences.note"
              placeholder="Allergies or requirements (optional)"
              size="lg"
              @update:model-value="(val) => (preferences = { ...preferences, note: String(val ?? '') })"
            />
          </div>

          <div class="mt-6 flex items-center gap-2.5">
            <UButton color="neutral" variant="outline" size="lg" class="flex-1" @click="skipPreferences">
              Skip for now
            </UButton>
            <UButton color="primary" size="lg" class="flex-1" @click="savePreferences">
              Save preferences
            </UButton>
          </div>
        </div>
      </template>
    </UDrawer>

    <!-- Lone leader invite crew modal -->
    <UModal
      v-model:open="inviteOpen"
      title="Invite your crew"
      description="Share this link so friends can swipe the same deck."
    >
      <template #content>
        <div class="p-6">
          <div class="eyebrow flex items-center gap-1.5">
            <UIcon name="i-ph-users-three-bold" class="size-3.5 text-[var(--accent-deep)]" />
            <span>Better with your crew</span>
          </div>
          <h3 class="h-display mt-1.5 text-2xl text-[var(--fg)]">
            Invite friends to swipe
          </h3>
          <p class="mt-2 text-sm leading-relaxed text-[var(--muted)]">
            Send your trip link so everyone can weigh in on the same places before you build the shared itinerary.
          </p>

          <div class="mt-4 flex items-center gap-2">
            <UInput
              :model-value="inviteLink"
              readonly
              size="md"
              class="flex-1 font-mono text-xs"
            />
            <UButton
              color="primary"
              size="md"
              :icon="inviteCopied ? 'i-ph-check-bold' : 'i-ph-copy-bold'"
              @click="copyInvite"
            >
              {{ inviteCopied ? "Copied" : "Copy" }}
            </UButton>
          </div>

          <div class="mt-5 flex justify-end">
            <UButton color="neutral" variant="ghost" size="sm" @click="dismissInvite">
              Maybe later
            </UButton>
          </div>
        </div>
      </template>
    </UModal>
  </section>
</template>
