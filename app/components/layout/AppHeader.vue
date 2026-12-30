<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    showTrip?: boolean;
    invert?: boolean;
    back?: string | null;
    backLabel?: string;
  }>(),
  {
    showTrip: true,
    invert: false,
    back: null,
    backLabel: "Back",
  }
);

const route = useRoute();
const authStore = useAuthStore();
const tripStore = useTripStore();
const colorMode = useColorMode();

const resolvedBack = computed(() => props.back ?? (route.meta.back as string | null) ?? null);
const resolvedBackLabel = computed(
  () => props.backLabel || (route.meta.backLabel as string) || "Back"
);
const resolvedInvert = computed(() => props.invert || Boolean(route.meta.invertHeader));

const isDark = computed(() => colorMode.value === "dark");

const userInitial = computed(() =>
  (authStore.profile?.username || authStore.user?.email || "U").slice(0, 1).toUpperCase()
);

function toggleTheme() {
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.classList.add("theme-switching");
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        root.classList.remove("theme-switching");
      })
    );
  }
  colorMode.preference = isDark.value ? "light" : "dark";
}
</script>

<template>
  <header
    class="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 px-4 md:px-6 transition-colors"
    :class="
      resolvedInvert
        ? 'bg-[var(--nav-bg)] text-[var(--nav-ink)] border-b border-white/10'
        : 'bg-[var(--bg)] text-[var(--fg)] border-b border-[var(--border)]'
    "
  >
    <div class="flex min-w-0 items-center gap-2.5">
      <NuxtLink
        v-if="resolvedBack"
        :to="resolvedBack"
        class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition-colors hover:bg-[var(--bg-alt)]"
        :class="resolvedInvert ? 'text-[var(--nav-ink)] hover:bg-white/10' : 'text-[var(--muted)]'"
      >
        <UIcon name="i-ph-caret-left-bold" class="size-3.5" />
        <span>{{ resolvedBackLabel }}</span>
      </NuxtLink>

      <NuxtLink
        to="/hub"
        class="shrink-0 text-base font-medium tracking-[-0.025em] select-none"
      >
        jet2<strong class="font-extrabold">holiday</strong>
      </NuxtLink>

      <span
        v-if="showTrip && tripStore.headerLabel"
        class="hidden sm:inline-flex items-center truncate rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums"
        :class="
          resolvedInvert
            ? 'border-white/15 bg-white/10 text-[var(--nav-ink)]'
            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]'
        "
      >
        {{ tripStore.headerLabel }}
      </span>
    </div>

    <div class="flex shrink-0 items-center gap-2">
      <button
        type="button"
        class="grid size-9 place-items-center rounded-full border transition-colors cursor-pointer"
        :class="
          resolvedInvert
            ? 'border-white/15 text-[var(--nav-ink)] hover:bg-white/10'
            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] hover:bg-[var(--bg-alt)]'
        "
        :title="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
        :aria-label="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
        @click="toggleTheme"
      >
        <UIcon :name="isDark ? 'i-ph-sun-dim-bold' : 'i-ph-moon-bold'" class="size-4" />
      </button>

      <NuxtLink
        v-if="authStore.user"
        to="/profile"
        class="grid size-9 place-items-center overflow-hidden rounded-full border border-[var(--border)] bg-[var(--fg)] text-xs font-bold text-[var(--surface)]"
        :title="authStore.profile?.username || authStore.user.email"
      >
        <img
          v-if="authStore.profile?.avatarUrl"
          :src="authStore.profile.avatarUrl"
          alt="Profile avatar"
          class="size-full object-cover"
        >
        <span v-else>{{ userInitial }}</span>
      </NuxtLink>

      <NuxtLink
        v-else
        to="/login"
        class="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--fg)] hover:border-[var(--fg)] transition-colors"
      >
        Log in
      </NuxtLink>
    </div>
  </header>
</template>
