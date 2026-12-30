<script setup lang="ts">
definePageMeta({
  requiresAuth: true,
  hideNav: true,
});

await navigateTo("/setup/step1", { replace: true });
</script>

<template>
  <div class="grid min-h-[60vh] place-items-center text-sm text-[var(--muted)]">
    Redirecting to trip setup…
  </div>
</template>
