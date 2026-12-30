<script setup lang="ts">
export interface RevealStats {
  travellers: number;
  preferences: number;
  shared: number;
}

defineProps<{
  stats: RevealStats | null | undefined;
}>();

const emit = defineEmits<{
  dismiss: [];
  view: [];
}>();
</script>

<template>
  <section
    v-if="stats && stats.travellers > 0"
    aria-label="Group analysis"
    class="relative rounded-[20px] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow)]"
  >
    <UButton
      icon="i-ph-x-bold"
      color="neutral"
      variant="ghost"
      size="xs"
      aria-label="Dismiss"
      class="absolute top-3.5 right-3.5"
      @click="emit('dismiss')"
    />

    <div class="eyebrow inline-flex items-center gap-1.5 text-[var(--muted)]">
      <UIcon name="i-ph-sparkle-fill" class="size-3.5 text-[var(--accent)]" />
      <span>Group intelligence</span>
    </div>

    <h3 class="h-display mt-2 text-xl text-[var(--fg)]">
      We analysed everyone's preferences.
    </h3>

    <div class="mt-4 grid grid-cols-3 gap-2.5">
      <div class="rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-center">
        <strong class="block text-xl font-extrabold tabular-nums text-[var(--fg)]">
          {{ stats.travellers }}
        </strong>
        <span class="mt-0.5 block text-[11px] font-medium text-[var(--muted)]">
          {{ stats.travellers === 1 ? "traveller" : "travellers" }}
        </span>
      </div>

      <div class="rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-center">
        <strong class="block text-xl font-extrabold tabular-nums text-[var(--fg)]">
          {{ stats.preferences }}
        </strong>
        <span class="mt-0.5 block text-[11px] font-medium text-[var(--muted)]">
          preferences
        </span>
      </div>

      <div class="rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-center">
        <strong class="block text-xl font-extrabold tabular-nums text-[var(--fg)]">
          {{ stats.shared }}
        </strong>
        <span class="mt-0.5 block text-[11px] font-medium text-[var(--muted)]">
          {{ stats.shared === 1 ? "shared priority" : "shared priorities" }}
        </span>
      </div>
    </div>

    <p class="mt-3.5 text-sm text-[var(--muted)]">
      Your group plan is ready.
    </p>

    <UButton
      color="primary"
      size="lg"
      block
      trailing-icon="i-ph-arrow-right-bold"
      class="mt-4"
      @click="emit('view')"
    >
      See the plan
    </UButton>
  </section>
</template>
