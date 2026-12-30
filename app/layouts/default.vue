<script setup lang="ts">
const route = useRoute();

const showNav = computed(() => !route.meta.hideNav);
const showHeader = computed(() => !route.meta.hideHeader);
</script>

<template>
  <div class="min-h-dvh bg-[var(--bg)] text-[var(--fg)] flex flex-col">
    <LayoutAppHeader v-if="showHeader" :show-trip="true" />

    <main
      class="flex-1 w-full"
      :class="showNav ? 'md:pl-[92px] pb-24 md:pb-8' : 'pb-8'"
    >
      <slot />
    </main>

    <LayoutAppNav v-if="showNav" />
  </div>
</template>
