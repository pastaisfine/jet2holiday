<script setup lang="ts">
definePageMeta({
  layout: "auth",
  hideHeader: true,
});

const authStore = useAuthStore();

function startTrip() {
  navigateTo("/setup/step1");
}
</script>

<template>
  <section class="relative min-h-dvh overflow-hidden flex flex-col justify-between bg-[var(--bg)]">
    <!-- Full-bleed destination photography -->
    <div class="absolute inset-0 z-0">
      <img
        src="/images/alfama.jpg"
        alt="Lisbon rooftops"
        class="size-full object-cover"
      >
      <div
        class="absolute inset-0"
        style="background: linear-gradient(180deg, rgba(25, 38, 28, 0.45) 0%, rgba(25, 38, 28, 0.14) 45%, rgba(25, 38, 28, 0.78) 100%)"
      />
    </div>

    <!-- Top Brand Pill -->
    <div class="relative z-10 mx-auto w-full max-w-lg px-6 pt-7 flex items-center justify-between">
      <div class="inline-flex items-center gap-2 rounded-full bg-[var(--fg)] px-3.5 py-1.5 text-[var(--surface)] shadow-[var(--shadow)]">
        <span class="text-sm font-medium tracking-[-0.02em]">
          jet2<strong class="font-extrabold text-[var(--accent)]">holiday</strong>
        </span>
        <span class="size-1 rounded-full bg-[var(--accent)]" />
        <span class="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] opacity-85">
          Group Travel
        </span>
      </div>

      <NuxtLink
        v-if="authStore.user"
        to="/hub"
        class="rounded-full bg-[var(--surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--fg)] border border-[var(--border)] hover:opacity-90 transition-opacity"
      >
        Open Hub
      </NuxtLink>
    </div>

    <!-- Bottom Warm Ivory Editorial Card -->
    <div class="relative z-10 mx-auto w-full max-w-lg px-4 pb-6 pt-12">
      <div class="rounded-[28px] border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-7 shadow-[var(--shadow-lift)] flex flex-col gap-4">
        <div class="flex items-center gap-2">
          <span class="size-2 rounded-full bg-[var(--accent)]" />
          <span class="eyebrow">Effortless alignment</span>
        </div>

        <h1 class="h-display text-[28px] sm:text-[32px] text-[var(--fg)]">
          The group trip that everyone says yes to.
        </h1>

        <p class="text-sm leading-relaxed text-[var(--muted)]">
          Everyone swipes. Everyone says why. One collective itinerary nobody has to be talked into.
        </p>

        <UButton
          block
          size="xl"
          color="primary"
          trailing-icon="i-ph-arrow-right-bold"
          class="mt-1"
          @click="startTrip"
        >
          Start a trip
        </UButton>

        <div class="flex items-center justify-center pt-1 text-xs sm:text-[13px] text-[var(--muted)]">
          <template v-if="authStore.user">
            <span>
              Signed in as
              <strong class="font-semibold text-[var(--fg)]">
                {{ authStore.profile?.username || authStore.user.email }}
              </strong>
              ·
              <NuxtLink
                to="/profile"
                class="font-semibold text-[var(--fg)] underline underline-offset-2"
              >
                Profile
              </NuxtLink>
            </span>
          </template>
          <template v-else>
            <NuxtLink to="/login" class="hover:text-[var(--fg)] transition-colors">
              Already have an account?
              <strong class="font-semibold text-[var(--fg)] underline underline-offset-2">
                Sign in
              </strong>
            </NuxtLink>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>
