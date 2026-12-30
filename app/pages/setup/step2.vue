<script setup lang="ts">
definePageMeta({
  requiresAuth: true,
  hideNav: true,
  back: "/setup/step1",
  backLabel: "Step 1",
});

const authStore = useAuthStore();

const initials = computed(() =>
  (authStore.profile?.username || "You").slice(0, 2).toUpperCase()
);

const displayName = computed(() => authStore.profile?.username || "You");
</script>

<template>
  <section class="mx-auto w-full max-w-lg px-4 py-6 sm:py-8 flex flex-col gap-6">
    <!-- Step progress -->
    <div class="flex items-center gap-3">
      <UProgress :model-value="66" :max="100" color="primary" size="sm" class="flex-1" />
      <span class="font-mono text-xs font-semibold tabular-nums text-[var(--muted)]">2 / 3</span>
    </div>

    <div>
      <p class="eyebrow">Your crew</p>
      <h1 class="h-display mt-1 text-2xl sm:text-3xl text-[var(--fg)]">Who's coming?</h1>
      <p class="mt-2 text-sm leading-relaxed text-[var(--muted)]">
        Invite your travel companions. They sign up or sign in to join your workspace and start
        swiping the same places.
      </p>
    </div>

    <div class="surface-card p-5 flex flex-col gap-4">
      <div
        class="flex items-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3"
      >
        <div
          class="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-xs font-bold text-[var(--accent-ink)]"
        >
          {{ initials }}
        </div>
        <div class="min-w-0 flex-1 flex items-center gap-2">
          <span class="truncate text-sm font-semibold text-[var(--fg)]">{{ displayName }}</span>
          <span
            class="shrink-0 rounded-full bg-[var(--fg)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--surface)]"
          >
            you · leader
          </span>
        </div>
        <UIcon
          name="i-ph-crown-fill"
          class="size-5 shrink-0 text-[var(--accent-deep)]"
          title="Trip leader"
        />
      </div>

      <p class="text-xs leading-relaxed text-[var(--muted)]">
        Your invite link appears as soon as the trip is created, on the deck screen. Continue to
        set your preferences first.
      </p>
    </div>

    <UButton
      block
      size="xl"
      color="primary"
      trailing-icon="i-ph-arrow-right-bold"
      to="/setup/step3"
    >
      Next
    </UButton>
  </section>
</template>
