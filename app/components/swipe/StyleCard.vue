<script setup lang="ts">
export interface StyleSummary {
  name?: string;
  tagline?: string;
  pace?: string;
  budget?: string;
}

export interface InterestBar {
  category: string;
  label: string;
  percent: number;
}

const STAGGER_MS = 100;

withDefaults(
  defineProps<{
    style?: StyleSummary;
    userName?: string;
    styleName?: string;
    interestBreakdown?: InterestBar[];
    evidenceLine?: string;
  }>(),
  {
    style: () => ({}),
    userName: "Alice",
    styleName: "",
    interestBreakdown: () => [],
    evidenceLine: "",
  }
);

const animateBars = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;

onMounted(() => {
  timer = setTimeout(() => {
    animateBars.value = true;
  }, 60);
});

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
});
</script>

<template>
  <article
    class="relative overflow-hidden rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[var(--shadow-lift)]"
  >
    <!-- Subtle editorial accent bar at top -->
    <div
      class="absolute inset-x-0 top-0 h-1 bg-[var(--accent)]"
      aria-hidden="true"
    />

    <div class="eyebrow flex items-center gap-2 text-[var(--muted)]">
      <span class="size-2 rounded-full bg-[var(--accent)]" aria-hidden="true" />
      <span>{{ userName }} · your travel style</span>
    </div>

    <!--
      `styleName` arrives already checked against the swipe tally by
      resolveStyleName, so this heading never disagrees with the bars below.
    -->
    <h1 class="h-display mt-2.5 text-3xl sm:text-4xl text-[var(--fg)]">
      {{ styleName || style?.name || "Explorer" }}
    </h1>

    <div
      v-if="evidenceLine"
      class="mt-2 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--muted)]"
    >
      {{ evidenceLine }}
    </div>

    <p class="mt-3 text-sm leading-relaxed text-[var(--fg)]/85">
      {{
        style?.tagline ||
        "Your travel personality is inferred from your swipe decisions."
      }}
    </p>

    <div v-if="interestBreakdown.length > 0" class="mt-6">
      <div class="mb-3 flex items-baseline justify-between gap-2">
        <span class="eyebrow text-[var(--fg)]">Top matches</span>
        <span class="text-xs text-[var(--muted)]">Share of your likes</span>
      </div>

      <div class="space-y-3">
        <div v-for="(item, index) in interestBreakdown" :key="item.category">
          <div class="mb-1 flex items-center justify-between text-xs">
            <span class="font-semibold text-[var(--fg)]">{{ item.label }}</span>
            <span class="font-mono font-semibold tabular-nums text-[var(--muted)]">
              {{ item.percent }}%
            </span>
          </div>
          <div class="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-alt)]">
            <div
              class="h-full rounded-full bg-[var(--fg)] transition-[width] duration-500 ease-out"
              :style="{
                width: animateBars ? `${item.percent}%` : '0%',
                transitionDelay: `${index * STAGGER_MS}ms`,
              }"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- Pace and budget only: dining sits in the editable preferences table below. -->
    <div
      v-if="style?.pace || style?.budget"
      class="mt-5 flex flex-wrap gap-2 border-t border-[var(--border)] pt-4"
    >
      <UBadge
        v-if="style?.pace"
        variant="subtle"
        color="success"
        size="md"
        class="px-3 py-1 text-xs font-semibold"
      >
        Pace · {{ style.pace }}
      </UBadge>
      <UBadge
        v-if="style?.budget"
        variant="outline"
        color="neutral"
        size="md"
        class="px-3 py-1 text-xs font-semibold"
      >
        Budget · {{ style.budget }}
      </UBadge>
    </div>
  </article>
</template>
