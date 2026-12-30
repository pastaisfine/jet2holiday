<script setup lang="ts">
import { deleteSwipe, getUserSwipes } from "~/services/tripService";
import { describeCategory } from "~/lib/preferenceProfile";

definePageMeta({
  requiresAuth: true,
  back: "/swipe",
  backLabel: "Deck",
});

interface SwipeRow {
  id: string;
  card_id: string;
  card_name: string;
  category?: string | null;
  direction: "like" | "skip";
  swiped_at?: string;
}

const LISBON_FALLBACK = "Lisbon, Portugal";

const authStore = useAuthStore();
const tripStore = useTripStore();
const supabase = useSupabase();

const rows = ref<SwipeRow[]>([]);
const loading = ref(true);
const error = ref("");
const busyId = ref<string | null>(null);
const locked = ref(false);
const filter = ref<"all" | "like" | "skip">("all");

async function loadHistory() {
  if (!authStore.user?.id) {
    loading.value = false;
    return;
  }

  loading.value = true;
  error.value = "";

  const id = tripStore.tripId || null;
  const destination = tripStore.dest || LISBON_FALLBACK;

  let isLocked = false;
  if (id) {
    try {
      const { data } = await supabase
        .from("trips")
        .select("preferences_locked_at")
        .eq("id", id)
        .maybeSingle();
      isLocked = Boolean(data?.preferences_locked_at);
    } catch {
      // Fail open: the list still loads; database trigger enforces lock on write.
    }
  }

  try {
    const result = await getUserSwipes({ tripId: id, destination });
    rows.value = (result || []) as SwipeRow[];
  } catch (thrown: unknown) {
    error.value = (thrown as Error)?.message || "Could not load your picks.";
  } finally {
    locked.value = isLocked;
    loading.value = false;
  }
}

watch(
  () => [authStore.user?.id, tripStore.tripId, tripStore.dest],
  () => {
    loadHistory();
  },
  { immediate: true }
);

const likedCount = computed(() => rows.value.filter((r) => r.direction === "like").length);
const skippedCount = computed(() => rows.value.filter((r) => r.direction === "skip").length);

const filteredRows = computed(() => {
  const sorted = [...rows.value].sort((a, b) =>
    String(b.swiped_at || "").localeCompare(String(a.swiped_at || ""))
  );
  if (filter.value === "all") return sorted;
  return sorted.filter((r) => r.direction === filter.value);
});

async function flipVerdict(row: SwipeRow) {
  if (locked.value || busyId.value) return;
  const next: "like" | "skip" = row.direction === "like" ? "skip" : "like";
  const prev = row.direction;

  busyId.value = row.id;
  error.value = "";
  rows.value = rows.value.map((r) => (r.id === row.id ? { ...r, direction: next } : r));

  const { error: updateErr } = await supabase
    .from("swipes")
    .update({ direction: next })
    .eq("id", row.id);

  if (updateErr) {
    rows.value = rows.value.map((r) => (r.id === row.id ? { ...r, direction: prev } : r));
    error.value = "That pick could not be changed. Preferences may be locked.";
  }

  busyId.value = null;
}

async function removeRow(row: SwipeRow) {
  if (locked.value || busyId.value) return;

  busyId.value = row.id;
  error.value = "";
  const snapshot = [...rows.value];
  rows.value = rows.value.filter((r) => r.id !== row.id);

  const ok = await deleteSwipe(row.id);
  if (!ok) {
    rows.value = snapshot;
    error.value = "That pick could not be removed. Preferences may be locked.";
  }

  busyId.value = null;
}
</script>

<template>
  <section class="mx-auto flex w-full max-w-2xl flex-col gap-5 px-5 pt-6 pb-12">
    <header>
      <div class="eyebrow">Swipe deck</div>
      <h1 class="h-display mt-1 text-3xl text-[var(--fg)]">Your picks</h1>
      <p class="mt-1.5 text-sm text-[var(--muted)]">
        Every place you kept or passed on. Change your mind here and it sticks.
      </p>
    </header>

    <UAlert
      v-if="locked"
      color="warning"
      variant="subtle"
      icon="i-ph-lock-bold"
      title="Preferences locked"
      description="The leader has built the plan, so these picks are frozen. Your itinerary is already built from them."
    />

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      icon="i-ph-warning-circle-bold"
      :description="error"
    />

    <!-- Filter pills -->
    <div v-if="!loading && rows.length > 0" class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold tabular-nums transition-colors cursor-pointer"
        :class="
          filter === 'all'
            ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--surface)]'
            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] hover:border-[var(--fg)]'
        "
        @click="filter = 'all'"
      >
        <span>All</span>
        <span class="opacity-75">{{ rows.length }}</span>
      </button>

      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold tabular-nums transition-colors cursor-pointer"
        :class="
          filter === 'like'
            ? 'border-[var(--gerund)] bg-[var(--gerund)] text-[var(--on-photo)]'
            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] hover:border-[var(--gerund)]'
        "
        @click="filter = 'like'"
      >
        <span>Kept</span>
        <span class="opacity-80">{{ likedCount }}</span>
      </button>

      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold tabular-nums transition-colors cursor-pointer"
        :class="
          filter === 'skip'
            ? 'border-[var(--nom)] bg-[var(--nom)] text-[var(--on-photo)]'
            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] hover:border-[var(--nom)]'
        "
        @click="filter = 'skip'"
      >
        <span>Passed</span>
        <span class="opacity-80">{{ skippedCount }}</span>
      </button>
    </div>

    <!-- Loading state -->
    <div v-if="loading" class="surface-card flex items-center justify-center gap-2.5 p-8 text-sm text-[var(--muted)]">
      <UIcon name="i-ph-spinner-gap-bold" class="size-4 animate-spin" />
      <span>Loading your picks…</span>
    </div>

    <!-- Empty state -->
    <div
      v-else-if="filteredRows.length === 0"
      class="surface-card flex flex-col items-center gap-3 p-8 text-center"
    >
      <UIcon name="i-ph-cards-three-duotone" class="size-10 text-[var(--muted)]" />
      <p class="max-w-xs text-sm text-[var(--muted)]">
        {{
          rows.length === 0
            ? "Nothing here yet. Every place you swipe will show up on this screen."
            : "No places match this filter."
        }}
      </p>
    </div>

    <!-- History list -->
    <div v-else class="surface-card divide-y divide-[var(--border)] overflow-hidden">
      <div
        v-for="row in filteredRows"
        :key="row.id"
        class="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
      >
        <div class="min-w-0 flex-1">
          <div class="truncate text-sm font-semibold text-[var(--fg)]">
            {{ row.card_name }}
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-1.5">
            <UBadge
              :color="row.direction === 'like' ? 'success' : 'error'"
              variant="subtle"
              size="sm"
            >
              {{ row.direction === "like" ? "Kept" : "Passed" }}
            </UBadge>
            <span
              v-if="row.category"
              class="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[var(--muted)]"
            >
              {{ describeCategory(row.category) }}
            </span>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1.5">
          <UButton
            color="neutral"
            variant="outline"
            size="xs"
            :disabled="locked || busyId === row.id"
            @click="flipVerdict(row)"
          >
            {{ row.direction === "like" ? "Pass" : "Keep" }}
          </UButton>
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-ph-trash-bold"
            :aria-label="`Remove ${row.card_name}`"
            :disabled="locked || busyId === row.id"
            @click="removeRow(row)"
          />
        </div>
      </div>
    </div>

    <div class="pt-1">
      <UButton to="/swipe" color="neutral" variant="outline" size="lg" block icon="i-ph-arrow-left-bold">
        Back to the deck
      </UButton>
    </div>
  </section>
</template>
