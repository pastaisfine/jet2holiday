<script setup lang="ts">
const authStore = useAuthStore();

onMounted(() => {
  authStore.init();
});
</script>

<template>
  <UApp>
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </UApp>
</template>
