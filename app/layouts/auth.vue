<script setup lang="ts">
const route = useRoute();

const showHeader = computed(() => !route.meta.hideHeader);
</script>

<template>
  <div class="min-h-dvh bg-[var(--bg)] text-[var(--fg)] flex flex-col">
    <LayoutAppHeader v-if="showHeader" :show-trip="false" />

    <main class="flex-1 w-full">
      <slot />
    </main>
  </div>
</template>
