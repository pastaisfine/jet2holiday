<script setup lang="ts">
const props = defineProps<{
  chips: string[];
  selected: string[];
}>();

const emit = defineEmits<{
  toggle: [reason: string];
}>();

function isSelected(chip: string) {
  return props.selected.includes(chip);
}
</script>

<template>
  <div class="flex flex-wrap gap-2">
    <button
      v-for="chip in chips"
      :key="chip"
      type="button"
      class="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
      :class="
        isSelected(chip)
          ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--surface)]'
          : 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] hover:border-[var(--fg)]'
      "
      :aria-pressed="isSelected(chip)"
      @click="emit('toggle', chip)"
    >
      <UIcon v-if="isSelected(chip)" name="i-ph-check-bold" class="size-3.5" />
      <span>{{ chip }}</span>
    </button>
  </div>
</template>
