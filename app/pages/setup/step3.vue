<script setup lang="ts">
import { EMPTY_PREFERENCES } from "~/components/common/PreferenceForm.vue";
import { normaliseStoredPreferences } from "~/lib/preferenceProfile";
import { createOrUpdateTrip } from "~/services/tripService";

definePageMeta({
  requiresAuth: true,
  hideNav: true,
  back: "/setup/step2",
  backLabel: "Step 2",
});

const CHIPS = [
  { id: "halal", label: "Halal-friendly", icon: "i-ph-star", iconActive: "i-ph-star-fill" },
  { id: "baby", label: "Traveling with a baby", icon: "i-ph-baby", iconActive: "i-ph-baby-fill" },
  {
    id: "minimal_walking",
    label: "Minimal walking",
    icon: "i-ph-person-simple-walk",
    iconActive: "i-ph-person-simple-walk-fill",
  },
  {
    id: "step_free",
    label: "Step-free access",
    icon: "i-ph-wheelchair",
    iconActive: "i-ph-wheelchair-fill",
  },
  {
    id: "vegetarian",
    label: "Vegetarian-friendly",
    icon: "i-ph-leaf",
    iconActive: "i-ph-leaf-fill",
  },
  {
    id: "budget",
    label: "Budget-friendly",
    icon: "i-ph-currency-dollar",
    iconActive: "i-ph-currency-dollar-fill",
  },
  { id: "late_starts", label: "Late starts", icon: "i-ph-moon", iconActive: "i-ph-moon-fill" },
  { id: "avoid_crowds", label: "Avoid crowds", icon: "i-ph-peace", iconActive: "i-ph-peace-fill" },
] as const;

function chipsToPrefPatch(selectedIds: string[]) {
  const dietary: string[] = [];
  const requirements: string[] = [];
  let foodBudget = "";
  let rhythm = "";

  if (selectedIds.includes("halal")) dietary.push("Halal");
  if (selectedIds.includes("vegetarian")) dietary.push("Vegetarian");
  if (selectedIds.includes("budget")) foodBudget = "Value-focused";
  if (selectedIds.includes("late_starts")) rhythm = "Relaxed mornings";
  if (selectedIds.includes("minimal_walking")) requirements.push("Minimal walking between stops");
  if (selectedIds.includes("step_free")) requirements.push("Step-free access needed");
  if (selectedIds.includes("avoid_crowds")) requirements.push("Avoid crowded places");
  if (selectedIds.includes("baby")) requirements.push("Travelling with a baby");

  return { dietary, foodBudget, rhythm, requirements };
}

const route = useRoute();
const authStore = useAuthStore();
const tripStore = useTripStore();
const deckStore = useDeckStore();
const supabase = useSupabase();

const joinTripId = computed(() =>
  typeof route.query.joinTripId === "string" && route.query.joinTripId.trim()
    ? route.query.joinTripId.trim()
    : null
);

const selected = ref<string[]>([]);
const note = ref("");
const submitting = ref(false);

function toggleChip(id: string) {
  if (selected.value.includes(id)) {
    selected.value = selected.value.filter((item) => item !== id);
  } else {
    selected.value = [...selected.value, id];
  }
}

async function buildItinerary() {
  submitting.value = true;

  try {
    const finalDest = tripStore.dest?.trim() || "Lisbon, Portugal";
    const localStart = tripStore.startDate ? new Date(tripStore.startDate) : null;
    const localEnd = tripStore.endDate ? new Date(tripStore.endDate) : null;

    const preferenceId = authStore.profile?.id || authStore.profile?.username || "guest";
    const existingRaw = (tripStore.preferenceProfiles?.[preferenceId] || {}) as Record<
      string,
      unknown
    >;
    const existing = normaliseStoredPreferences({
      ...EMPTY_PREFERENCES,
      ...existingRaw,
    }) as Record<string, any>;

    const { dietary, foodBudget, rhythm, requirements } = chipsToPrefPatch(selected.value);
    const mergedDietary = [...new Set([...(existing.dietary || []), ...dietary])];
    const mergedRequirements = [...new Set([...(existing.requirements || []), ...requirements])];

    const preferences = {
      ...existing,
      dietary: mergedDietary,
      requirements: mergedRequirements,
      foodBudget: foodBudget || existing.foodBudget,
      rhythm: rhythm || existing.rhythm,
      note: note.value || existing.note,
      completed: true,
      skipped: false,
    };

    tripStore.savePreferenceProfile(preferenceId, preferences);

    if (authStore.session?.user?.id) {
      try {
        await supabase
          .from("profiles")
          .update({
            special_preferences: selected.value,
            dietary: mergedDietary,
            food_budget: foodBudget || undefined,
            rhythm: rhythm || undefined,
            preference_note: note.value || undefined,
            preferences_completed: true,
          })
          .eq("id", authStore.session.user.id);
      } catch {
        // Non-blocking profile sync.
      }
    }

    if (joinTripId.value) {
      if (joinTripId.value !== tripStore.tripId) {
        tripStore.setTripId(joinTripId.value);
      }
    } else {
      let createdTripId = tripStore.tripId;
      try {
        const trip = await createOrUpdateTrip({
          tripId: tripStore.tripId || undefined,
          destination: finalDest,
          startDate: localStart,
          endDate: localEnd,
          leaderId: authStore.session?.user?.id,
        });
        if (trip?.id) {
          createdTripId = trip.id;
          tripStore.setTripId(trip.id);
        }
      } catch {
        // Non-blocking trip upsert.
      }

      tripStore.update({
        cardsDeckId: null,
        pipelineCompleted: false,
        pipelineDest: finalDest,
        pipelineThinFallback: false,
        pipelineFailureCode: null,
        tripId: createdTripId || tripStore.tripId || null,
      });

      deckStore.resetDeck();

      if (localStart && localEnd) {
        deckStore.startPipeline({
          destination: finalDest,
          startDate: localStart.toISOString(),
          endDate: localEnd.toISOString(),
          preferences,
          tripId: createdTripId || tripStore.tripId || null,
        });
      }
    }

    await navigateTo("/swipe");
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <section class="mx-auto w-full max-w-lg px-4 py-6 sm:py-8 flex flex-col gap-6">
    <!-- Step progress -->
    <div class="flex items-center gap-3">
      <UProgress :model-value="100" :max="100" color="primary" size="sm" class="flex-1" />
      <span class="font-mono text-xs font-semibold tabular-nums text-[var(--muted)]">3 / 3</span>
    </div>

    <div>
      <p class="eyebrow">Preferences</p>
      <h1 class="h-display mt-1 text-2xl sm:text-3xl text-[var(--fg)]">Any special preferences?</h1>
      <p class="mt-1 text-sm text-[var(--muted)]">Optional</p>
    </div>

    <!-- Chips grid -->
    <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      <button
        v-for="chip in CHIPS"
        :key="chip.id"
        type="button"
        class="flex items-center gap-2.5 rounded-[16px] border px-3.5 py-3 text-left text-sm font-semibold transition-colors cursor-pointer"
        :class="
          selected.includes(chip.id)
            ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--surface)]'
            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] hover:border-[var(--fg)]'
        "
        @click="toggleChip(chip.id)"
      >
        <UIcon
          :name="selected.includes(chip.id) ? chip.iconActive : chip.icon"
          class="size-4.5 shrink-0"
        />
        <span>{{ chip.label }}</span>
      </button>
    </div>

    <!-- Free-text note -->
    <div class="surface-card p-4">
      <UTextarea
        v-model="note"
        :rows="3"
        variant="none"
        placeholder="Add other preferences, like quiet cafés, kid-friendly places…"
        class="w-full"
      />
    </div>

    <UButton
      block
      size="xl"
      color="primary"
      icon="i-ph-sparkle-fill"
      :loading="submitting"
      @click="buildItinerary"
    >
      {{ submitting ? "Building your itinerary…" : "Build my itinerary" }}
    </UButton>
  </section>
</template>
