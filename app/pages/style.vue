<script setup lang="ts">
import StyleCard from "~/components/swipe/StyleCard.vue";
import {
  getLikedSwipes,
  getPreferenceSummary,
  getTripPreferenceSummaries,
  readPreferenceHandoff,
} from "~/services/preference";
import { getTripMembers } from "~/services/tripService";
import {
  CATEGORIES,
  describeCategory,
  normaliseDietary,
  normalisePreferenceValue,
  resolveStyleName,
  statedPreferenceValue,
  toEvidenceLine,
  toGroupInsight,
  toIdealDay,
  toInterestBars,
  toLegacyTally,
  topCategoryFromTally,
} from "~/lib/preferenceProfile";

const LISBON_FALLBACK = "Lisbon, Portugal";

interface StoredSummaryRow {
  style_name?: string;
  tagline?: string;
  pace?: string;
  budget_preference?: string;
  dining_preference?: string;
  interests?: string[];
  dislikes?: string[];
  priorities?: string[];
  reasoning_insights?: string[];
  swipe_count?: number;
  category_tally?: unknown[];
}

interface CrewMemberSummary {
  id: string;
  name: string;
  label: string;
}

function fromRow(row: StoredSummaryRow) {
  return {
    summary: {
      styleName: row.style_name,
      tagline: row.tagline,
      pace: row.pace,
      budgetPreference: row.budget_preference,
      diningPreference: row.dining_preference,
      interests: row.interests,
      dislikes: row.dislikes,
      priorities: row.priorities,
      reasoningInsights: row.reasoning_insights,
    },
    metadata: {
      swipeCount: row.swipe_count,
      categoryTally: row.category_tally,
    },
  };
}

const authStore = useAuthStore();
const tripStore = useTripStore();

const userName = computed(() => authStore.profile?.username || "Alice");
const preferenceId = computed(
  () => authStore.profile?.id || authStore.profile?.username || "guest"
);
const preferences = computed(
  () => (tripStore.preferenceProfiles?.[preferenceId.value] || null) as Record<string, any> | null
);

const handoff = computed(() => {
  return (
    readPreferenceHandoff({
      userId: authStore.profile?.id,
      tripId: tripStore.tripId,
      destination: tripStore.dest || LISBON_FALLBACK,
    }) || { summary: {}, metadata: {} }
  );
});

const evidenceScope = computed(
  () =>
    `${authStore.profile?.id || "guest"}::${tripStore.tripId || ""}::${tripStore.dest || LISBON_FALLBACK}`
);

const storedEvidence = shallowRef<{
  scope: string;
  rows: Array<{ name: string; category?: string | null }>;
  row: StoredSummaryRow | null;
} | null>(null);
const crewMembers = ref<CrewMemberSummary[]>([]);

const evidence = computed(() =>
  storedEvidence.value?.scope === evidenceScope.value ? storedEvidence.value : null
);
const likedSwipes = computed(() => evidence.value?.rows || []);
const stored = computed(() => evidence.value?.row || null);

const activeAnalysis = computed(() =>
  stored.value ? fromRow(stored.value) : (handoff.value as { summary: Record<string, any>; metadata: Record<string, any> })
);
const summary = computed(() => activeAnalysis.value.summary || {});
const metadata = computed(() => activeAnalysis.value.metadata || {});

// Load durable evidence for the signed-in traveller.
watch(
  [() => tripStore.tripId, () => tripStore.dest, evidenceScope],
  async ([tripId, dest, scope], _old, onCleanup) => {
    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });

    const destination = dest || LISBON_FALLBACK;
    try {
      const [rows, row] = await Promise.all([
        getLikedSwipes({ tripId, destination }),
        getPreferenceSummary({ tripId, destination }),
      ]);
      if (cancelled) return;
      storedEvidence.value = {
        scope,
        rows: rows || [],
        row: (row as StoredSummaryRow | null) || null,
      };
    } catch (err) {
      console.error("Failed to load stored preference evidence:", err);
    }
  },
  { immediate: true }
);

// Load crew members and their stored style labels.
watch(
  [() => authStore.profile?.id, () => tripStore.tripId],
  async ([profileId, tripId], _old, onCleanup) => {
    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });

    if (!tripId) {
      crewMembers.value = [];
      return;
    }

    try {
      const [members, summaries] = await Promise.all([
        getTripMembers(tripId),
        getTripPreferenceSummaries(tripId),
      ]);
      if (cancelled) return;

      const summaryMap: Record<string, string> = {};
      (summaries || []).forEach((s: { user_id: string; style_name?: string; tagline?: string }) => {
        summaryMap[s.user_id] = s.style_name || s.tagline || "Still deciding";
      });

      crewMembers.value = (members || [])
        .filter((m: { userId: string }) => m.userId !== profileId)
        .map((m: { membershipId: string; userId: string; username: string }) => ({
          id: m.membershipId,
          name: m.username,
          label: summaryMap[m.userId] || "Still deciding",
        }));
    } catch (err) {
      console.error("Failed to load crew members:", err);
    }
  },
  { immediate: true }
);

const planning = computed(() => ({
  pace:
    statedPreferenceValue(preferences.value?.density) ??
    normalisePreferenceValue(summary.value.pace),
  budget:
    statedPreferenceValue(preferences.value?.foodBudget) ??
    normalisePreferenceValue(summary.value.budgetPreference),
  food: normalisePreferenceValue(preferences.value?.dining),
  dietary: normaliseDietary(preferences.value?.dietary),
}));

const style = computed(() => ({
  name: summary.value.styleName || "Curious Explorer",
  tagline:
    summary.value.tagline ||
    "Your travel personality is inferred from your swipe decisions.",
  pace: planning.value.pace,
  budget: planning.value.budget,
}));

const tally = computed(() =>
  Array.isArray(metadata.value.categoryTally) && metadata.value.categoryTally.length > 0
    ? metadata.value.categoryTally
    : toLegacyTally(summary.value.interests || [])
);

const interestBreakdown = computed(() =>
  toInterestBars(tally.value, { limit: CATEGORIES.length })
);

const styleName = computed(() => resolveStyleName(summary.value.styleName, tally.value));

const evidenceLine = computed(() =>
  toEvidenceLine({ swipeCount: metadata.value.swipeCount || 0 })
);

const idealDay = computed(() => toIdealDay(likedSwipes.value, tally.value));

const groupInsight = computed(() =>
  toGroupInsight(crewMembers.value, topCategoryFromTally(tally.value))
);

watch(
  styleName,
  (name) => {
    if (name) tripStore.markStyleSeen(name);
  },
  { immediate: true }
);

const reasoning = computed<string[]>(() => summary.value.reasoningInsights || []);
const dislikes = computed<string[]>(() => summary.value.dislikes || []);
const priorities = computed<string[]>(() => summary.value.priorities || []);
const hasPreferences = computed(
  () => Boolean(preferences.value && (preferences.value.completed || preferences.value.skipped))
);

const planningRows = computed(() => [
  { label: "Pace", value: planning.value.pace },
  { label: "Budget", value: planning.value.budget },
  { label: "Food", value: planning.value.food },
  { label: "Dietary", value: planning.value.dietary },
]);

function editPreferences() {
  if (typeof sessionStorage !== "undefined") {
    sessionStorage.setItem("edit-preferences", "true");
  }
  navigateTo("/swipe");
}
</script>

<template>
  <section class="mx-auto flex w-full max-w-2xl flex-col gap-4 px-5 pt-6 pb-12">
    <!-- Primary travel identity card -->
    <StyleCard
      :style="style"
      :user-name="userName"
      :style-name="styleName"
      :interest-breakdown="interestBreakdown"
      :evidence-line="evidenceLine"
    />

    <!-- Stated planning preferences -->
    <div v-if="hasPreferences" class="surface-card p-5">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-base font-bold tracking-tight text-[var(--fg)]">
          Your planning preferences
        </h2>
        <UButton
          color="neutral"
          variant="outline"
          size="xs"
          icon="i-ph-sliders-horizontal-bold"
          @click="editPreferences"
        >
          Edit
        </UButton>
      </div>

      <p v-if="preferences?.skipped" class="mt-2 text-sm text-[var(--muted)]">
        Not set yet. You can add these anytime.
      </p>

      <dl v-else class="mt-3.5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div
          v-for="row in planningRows"
          :key="row.label"
          class="rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5"
        >
          <dt class="eyebrow">{{ row.label }}</dt>
          <dd class="mt-1 text-sm font-semibold text-[var(--fg)]">
            {{ row.value || "Flexible" }}
          </dd>
        </div>
      </dl>

      <p
        v-if="preferences?.note"
        class="mt-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs text-[var(--muted)]"
      >
        <strong class="font-semibold text-[var(--fg)]">Note:</strong>
        {{ preferences.note }}
      </p>
    </div>

    <!-- Collapsible reasoning & ruled-out evidence -->
    <details
      v-if="reasoning.length > 0 || dislikes.length > 0"
      class="surface-card group p-5"
    >
      <summary class="flex cursor-pointer list-none items-center justify-between text-base font-bold tracking-tight text-[var(--fg)]">
        <span>Why we learned this</span>
        <UIcon
          name="i-ph-caret-down-bold"
          class="size-4 text-[var(--muted)] transition-transform group-open:rotate-180"
        />
      </summary>

      <ul v-if="reasoning.length > 0" class="mt-3.5 space-y-2 text-sm text-[var(--fg)]/90">
        <li v-for="line in reasoning" :key="line" class="flex items-start gap-2.5">
          <span class="mt-2 size-1.5 shrink-0 rounded-full bg-[var(--accent)]" aria-hidden="true" />
          <span class="leading-relaxed">{{ line }}</span>
        </li>
      </ul>

      <div v-if="dislikes.length > 0" class="mt-4 border-t border-[var(--border)] pt-3.5">
        <div class="eyebrow">Ruled out</div>
        <ul class="mt-2 space-y-1.5 text-sm text-[var(--muted)]">
          <li v-for="line in dislikes" :key="line" class="flex items-start gap-2.5">
            <span class="mt-2 size-1.5 shrink-0 rounded-full bg-[var(--nom)]" aria-hidden="true" />
            <span class="leading-relaxed">{{ line }}</span>
          </li>
        </ul>
      </div>
    </details>

    <!-- Priorities -->
    <div v-if="priorities.length > 0" class="surface-card p-5">
      <h2 class="text-base font-bold tracking-tight text-[var(--fg)]">
        We'll prioritise
      </h2>
      <div class="mt-3 flex flex-wrap gap-2">
        <UBadge
          v-for="priority in priorities"
          :key="priority"
          color="neutral"
          variant="subtle"
          size="md"
          class="px-3 py-1 text-xs font-semibold"
        >
          {{ priority }}
        </UBadge>
      </div>
    </div>

    <!-- Ideal day preview -->
    <div v-if="idealDay.length > 0" class="surface-card p-5">
      <h2 class="text-base font-bold tracking-tight text-[var(--fg)]">
        Your ideal day
      </h2>
      <p class="mt-1 text-xs text-[var(--muted)]">
        Built from the {{ idealDay.length === 1 ? "place" : "places" }} you liked most
      </p>

      <ol class="mt-3.5 divide-y divide-[var(--border)]">
        <li
          v-for="(stop, idx) in idealDay"
          :key="stop.name"
          class="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span class="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--bg-alt)] font-mono text-xs font-bold text-[var(--fg)]">
              {{ idx + 1 }}
            </span>
            <span class="truncate text-sm font-semibold text-[var(--fg)]">
              {{ stop.name }}
            </span>
          </div>
          <UBadge color="neutral" variant="outline" size="sm" class="shrink-0">
            {{ describeCategory(stop.category) }}
          </UBadge>
        </li>
      </ol>
    </div>

    <!-- Crew comparison -->
    <div class="surface-card p-5">
      <h2 class="text-base font-bold tracking-tight text-[var(--fg)]">
        Everyone else in the crew
      </h2>

      <div v-if="crewMembers.length > 0" class="mt-3 divide-y divide-[var(--border)]">
        <div
          v-for="member in crewMembers"
          :key="member.id"
          class="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
        >
          <span class="text-sm font-semibold text-[var(--fg)]">{{ member.name }}</span>
          <UBadge color="neutral" variant="subtle" size="sm">
            {{ member.label }}
          </UBadge>
        </div>
      </div>

      <p v-else class="mt-2 text-sm text-[var(--muted)]">
        Invite friends to compare travel styles and build a shared itinerary together.
      </p>

      <div
        v-if="groupInsight && groupInsight.tradeoffs.length > 0"
        class="mt-4 space-y-1.5 rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] p-3.5 text-xs leading-relaxed text-[var(--muted)]"
      >
        <p v-if="groupInsight.agrees.length > 0">
          <strong class="font-semibold text-[var(--fg)]">You agree with</strong>
          {{ groupInsight.agrees.map((m: { name: string }) => m.name).join(", ") }} on
          {{ describeCategory(groupInsight.topCategory).toLowerCase() }}.
        </p>
        <p>
          <strong class="font-semibold text-[var(--fg)]">Worth splitting hairs over:</strong>
          {{
            groupInsight.tradeoffs
              .map((m: { name: string; category: string }) => `${m.name} leans ${describeCategory(m.category).toLowerCase()}`)
              .join(", ")
          }}.
        </p>
      </div>
    </div>

    <!-- Primary CTA -->
    <div class="pt-1">
      <UButton
        to="/plan"
        color="primary"
        size="xl"
        block
        trailing-icon="i-ph-arrow-right-bold"
      >
        Show me the shared plan
      </UButton>
    </div>
  </section>
</template>
