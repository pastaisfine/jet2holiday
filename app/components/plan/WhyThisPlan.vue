<script setup lang="ts">
const props = defineProps<{
  rationale?: {
    bullets?: string[];
  } | null;
}>();

const bullets = computed(() => props.rationale?.bullets || []);
</script>

<template>
  <div
    v-if="bullets.length > 0"
    class="rounded-[18px] border border-[var(--border)] bg-[var(--surface-2)] p-4"
  >
    <div class="flex items-center gap-1.5 text-sm font-bold text-[var(--fg)]">
      <UIcon name="i-ph-sparkle-fill" class="size-4 text-[var(--accent-deep)]" />
      <span>Why this plan?</span>
    </div>
    <ul class="mt-2.5 space-y-1.5 pl-4 text-sm text-[var(--fg)] list-disc marker:text-[var(--muted)]">
      <li v-for="bullet in bullets" :key="bullet" class="leading-relaxed">
        {{ bullet }}
      </li>
    </ul>
  </div>
</template>
