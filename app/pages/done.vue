<script setup lang="ts">
const authStore = useAuthStore();
const deckStore = useDeckStore();

const userName = computed(() => authStore.profile?.username || "Alice");
</script>

<template>
  <section class="mx-auto flex w-full max-w-lg flex-col gap-4 px-5 pt-6 pb-12">
    <!-- Top header -->
    <header class="px-1">
      <div class="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 font-mono text-[10.5px] font-semibold tracking-[0.09em] text-[var(--muted)] uppercase">
        <span class="size-2 rounded-full bg-[var(--accent)]" aria-hidden="true" />
        <span>Swipes Completed · {{ userName }}</span>
      </div>

      <h1 class="h-display mt-3 text-3xl text-[var(--fg)]">
        You're done, {{ userName }}.
      </h1>

      <p class="mt-2 max-w-[42ch] text-sm leading-relaxed text-[var(--muted)]">
        {{ deckStore.likes }} likes and {{ deckStore.skips }} skips are now weighted signals shaping the group plan.
      </p>
    </header>

    <!-- Stats bento -->
    <div class="grid grid-cols-2 gap-3">
      <div class="surface-card flex flex-col items-center px-4 py-5 text-center">
        <div class="text-3xl font-extrabold tabular-nums tracking-tight text-[var(--gerund)]">
          {{ deckStore.likes }}
        </div>
        <div class="eyebrow mt-1">Liked</div>
      </div>

      <div class="surface-card flex flex-col items-center px-4 py-5 text-center">
        <div class="text-3xl font-extrabold tabular-nums tracking-tight text-[var(--nom)]">
          {{ deckStore.skips }}
        </div>
        <div class="eyebrow mt-1">Skipped</div>
      </div>
    </div>

    <!-- Collective preference model card -->
    <div class="surface-card flex flex-col gap-2.5 p-5">
      <div class="flex items-center gap-2">
        <span class="size-2 rounded-full bg-[var(--accent)]" aria-hidden="true" />
        <h2 class="text-base font-bold tracking-tight text-[var(--fg)]">
          The collective preference model
        </h2>
      </div>
      <p class="text-sm leading-relaxed text-[var(--muted)]">
        Your feedback tunes an individual style profile. When the rest of your crew completes their swipes,
        jet2holiday synthesizes a consensus schedule where every person is at least 75% satisfied.
      </p>
    </div>

    <!-- CTA -->
    <div class="mt-2 flex flex-col gap-2.5">
      <UButton
        to="/style"
        color="primary"
        size="xl"
        block
        trailing-icon="i-ph-arrow-right-bold"
      >
        Reveal my travel style
      </UButton>
      <UButton
        to="/swipe/history"
        color="neutral"
        variant="outline"
        size="lg"
        block
      >
        Review my picks
      </UButton>
    </div>
  </section>
</template>
