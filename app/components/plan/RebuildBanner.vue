<script setup lang="ts">
const props = defineProps<{
  info?: {
    count?: number;
    reasons?: string[];
    changed?: string[];
  } | null;
  capReached?: boolean;
  isLeader?: boolean;
  credit?: string | null;
  limit?: number;
}>();

const reasonCount = computed(() => props.info?.reasons?.length || 0);
</script>

<template>
  <div
    v-if="info && info.count"
    role="status"
    class="rounded-[16px] border border-[var(--border)] bg-[var(--warn-soft)] px-4 py-3 text-sm text-[var(--fg)]"
  >
    <div class="flex items-center gap-2 font-semibold">
      <UIcon name="i-ph-arrows-clockwise-bold" class="size-4 shrink-0 text-[var(--warn)]" />
      <span>
        Day rebuilt from {{ reasonCount }} {{ reasonCount === 1 ? "vote" : "votes" }}
        <template v-if="info.count > 1"> · rebuild {{ info.count }} of {{ limit }}</template>
      </span>
    </div>

    <div v-if="info.reasons?.length" class="mt-2 flex flex-wrap gap-1.5">
      <UBadge
        v-for="reason in info.reasons"
        :key="reason"
        color="neutral"
        variant="subtle"
        size="sm"
      >
        {{ reason }}
      </UBadge>
    </div>

    <div
      v-if="info.changed?.length"
      class="mt-2 flex items-start gap-1.5 text-xs text-[var(--muted)]"
    >
      <UIcon name="i-ph-arrow-right-bold" class="mt-0.5 size-3.5 shrink-0" />
      <span>New stops: {{ info.changed.join(", ") }}</span>
    </div>

    <div v-if="capReached" class="mt-2 text-xs font-medium text-[var(--fg)]">
      <template v-if="isLeader">
        The agents have done all they can with this day — edit it by hand, then the group can approve it.
      </template>
      <template v-else>
        {{ credit || "The trip creator" }} can now settle this day by hand.
      </template>
    </div>
  </div>
</template>
