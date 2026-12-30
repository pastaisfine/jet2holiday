<script setup lang="ts">
const route = useRoute();

interface NavItem {
  key: string;
  to: string;
  label: string;
  icon: string;
  iconActive: string;
  match: (path: string) => boolean;
}

const NAV_ITEMS: NavItem[] = [
  {
    key: "trip",
    to: "/hub",
    label: "Trip",
    icon: "i-ph-compass",
    iconActive: "i-ph-compass-fill",
    match: (p) => p === "/hub" || p.startsWith("/travel"),
  },
  {
    key: "swipe",
    to: "/swipe",
    label: "Swipe",
    icon: "i-ph-cards",
    iconActive: "i-ph-cards-fill",
    match: (p) => p.startsWith("/swipe") || p === "/done" || p === "/style",
  },
  {
    key: "plan",
    to: "/plan",
    label: "Plan",
    icon: "i-ph-map-trifold",
    iconActive: "i-ph-map-trifold-fill",
    match: (p) => p.startsWith("/plan"),
  },
  {
    key: "tasks",
    to: "/tasks",
    label: "Tasks",
    icon: "i-ph-check-square-offset",
    iconActive: "i-ph-check-square-offset-fill",
    match: (p) => p.startsWith("/tasks"),
  },
  {
    key: "group",
    to: "/group",
    label: "Group",
    icon: "i-ph-users",
    iconActive: "i-ph-users-fill",
    match: (p) => p.startsWith("/group"),
  },
];

function isItemActive(item: NavItem) {
  if (route.meta.navActive) {
    return route.meta.navActive === item.key;
  }
  return item.match(route.path);
}
</script>

<template>
  <!-- Desktop slim static left rail (pure CSS, zero rAF loops) -->
  <aside
    aria-label="Primary Navigation"
    class="hidden md:flex fixed left-0 top-14 bottom-0 z-20 w-[92px] flex-col items-center gap-2 border-r border-[var(--border)] bg-[var(--bg)] py-5"
  >
    <NuxtLink
      v-for="item in NAV_ITEMS"
      :key="item.key"
      :to="item.to"
      class="group relative flex w-16 flex-col items-center justify-center gap-1 rounded-2xl py-2.5 text-[11px] font-semibold transition-colors"
      :class="
        isItemActive(item)
          ? 'bg-[var(--nav-bg)] text-[var(--nav-ink)] shadow-sm'
          : 'text-[var(--muted)] hover:bg-[var(--bg-alt)] hover:text-[var(--fg)]'
      "
    >
      <UIcon
        :name="isItemActive(item) ? item.iconActive : item.icon"
        class="size-5"
      />
      <span>{{ item.label }}</span>
      <span
        v-if="isItemActive(item)"
        class="absolute -right-1 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-[var(--accent)]"
      />
    </NuxtLink>
  </aside>

  <!-- Mobile dark-pine capsule bottom bar -->
  <div
    class="md:hidden fixed inset-x-0 bottom-0 z-30 pointer-events-none flex justify-center px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
  >
    <nav
      aria-label="Bottom Navigation"
      class="pointer-events-auto flex items-center gap-1 rounded-full bg-[var(--nav-bg)] px-2.5 py-2 text-[var(--nav-ink)] shadow-[var(--shadow-lift)] ring-1 ring-white/10"
    >
      <NuxtLink
        v-for="item in NAV_ITEMS"
        :key="item.key"
        :to="item.to"
        :aria-label="item.label"
        :title="item.label"
        class="relative flex h-11 w-12 flex-col items-center justify-center rounded-full transition-colors"
        :class="
          isItemActive(item)
            ? 'text-[var(--nav-ink)]'
            : 'text-[var(--nav-ink)]/60 hover:text-[var(--nav-ink)]'
        "
      >
        <UIcon
          :name="isItemActive(item) ? item.iconActive : item.icon"
          class="size-[22px]"
        />
        <span
          v-if="isItemActive(item)"
          class="mt-1 size-1.5 rounded-full bg-[var(--accent)]"
        />
      </NuxtLink>
    </nav>
  </div>
</template>
