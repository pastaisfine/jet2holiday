<script setup lang="ts">
import { parseTripDate, todayInputValue } from "~/utils/date";

definePageMeta({
  requiresAuth: true,
  hideNav: true,
});

const tripStore = useTripStore();

const destLocked = computed(() =>
  Boolean(tripStore.pipelineCompleted && tripStore.pipelineDest)
);

const dest = ref(tripStore.dest || "");
const startDate = ref(tripStore.startDate ? tripStore.startDate.slice(0, 10) : "");
const endDate = ref(tripStore.endDate ? tripStore.endDate.slice(0, 10) : "");
const error = ref("");
const minToday = todayInputValue();

watch(startDate, (nextStart) => {
  if (endDate.value && nextStart && nextStart > endDate.value) {
    endDate.value = "";
  }
});

function handleNext() {
  if (!dest.value.trim()) {
    error.value = "Please enter a destination.";
    return;
  }

  error.value = "";
  tripStore.setDest(dest.value.trim());

  const parsedStart = startDate.value ? parseTripDate(startDate.value) : null;
  const parsedEnd = endDate.value ? parseTripDate(endDate.value) : null;

  tripStore.setDates(
    parsedStart ? parsedStart.toISOString() : null,
    parsedEnd ? parsedEnd.toISOString() : null
  );

  navigateTo("/setup/step2");
}
</script>

<template>
  <section class="mx-auto w-full max-w-lg px-4 py-6 sm:py-8 flex flex-col gap-6">
    <!-- Step progress -->
    <div class="flex items-center gap-3">
      <UProgress :model-value="33" :max="100" color="primary" size="sm" class="flex-1" />
      <span class="font-mono text-xs font-semibold tabular-nums text-[var(--muted)]">1 / 3</span>
    </div>

    <!-- Where to -->
    <div class="flex flex-col gap-3">
      <div>
        <p class="eyebrow">Destination</p>
        <h1 class="h-display mt-1 text-2xl sm:text-3xl text-[var(--fg)]">Where to?</h1>
      </div>

      <div class="surface-card p-5 overflow-visible">
        <HubDestinationAutocomplete
          v-model="dest"
          placeholder="Enter your destination (e.g. Lisbon, Portugal)"
          :disabled="destLocked"
          :hint="
            destLocked
              ? `Trip generated for ${tripStore.pipelineDest} — reset from Profile to start over.`
              : 'Search a city or region — recommendations adapt to your destination.'
          "
        />
      </div>
    </div>

    <!-- How long -->
    <div class="flex flex-col gap-3">
      <div>
        <p class="eyebrow">Dates</p>
        <h2 class="h-display mt-1 text-2xl sm:text-3xl text-[var(--fg)]">How long?</h2>
      </div>

      <div class="surface-card p-5 flex flex-col gap-3">
        <div class="flex items-center gap-2.5">
          <UIcon name="i-ph-calendar-blank-bold" class="size-5 shrink-0 text-[var(--muted)]" />
          <div class="grid flex-1 grid-cols-[1fr_auto_1fr] items-center gap-2">
            <input
              v-model="startDate"
              type="date"
              :min="minToday"
              aria-label="Start date"
              class="h-11 min-w-0 w-full rounded-[12px] border border-[var(--border)] bg-[var(--bg)] px-3 text-sm tabular-nums transition-colors focus:border-[var(--fg)] focus:outline-none"
              :class="startDate ? 'text-[var(--fg)]' : 'text-[var(--muted)]'"
            >
            <span class="text-sm text-[var(--muted)]">–</span>
            <input
              v-model="endDate"
              type="date"
              :min="startDate || minToday"
              aria-label="End date"
              class="h-11 min-w-0 w-full rounded-[12px] border border-[var(--border)] bg-[var(--bg)] px-3 text-sm tabular-nums transition-colors focus:border-[var(--fg)] focus:outline-none"
              :class="endDate ? 'text-[var(--fg)]' : 'text-[var(--muted)]'"
            >
          </div>
        </div>

        <p class="pl-7 text-xs leading-relaxed text-[var(--muted)]">
          Optional — but your dates set how many places we find, so a single day gets a short list
          and a week gets a long one.
        </p>
      </div>
    </div>

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      icon="i-ph-warning-circle-bold"
      :description="error"
    />

    <UButton
      block
      size="xl"
      color="primary"
      trailing-icon="i-ph-arrow-right-bold"
      @click="handleNext"
    >
      Next
    </UButton>
  </section>
</template>
