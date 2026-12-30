<script setup lang="ts">
import {
  tallySuggestionVotes,
  majorityNeeded,
  mySuggestionVote,
} from "~/services/planCollaboration";

export interface PlanSuggestionItem {
  id: string;
  day_index: number;
  type: "add" | "remove" | "replace" | string;
  status: string;
  proposer_name?: string;
  payload?: Record<string, any>;
  plan_suggestion_votes?: Array<{ user_id: string; vote: "up" | "down" }>;
}

const props = withDefaults(
  defineProps<{
    suggestions: PlanSuggestionItem[];
    members: Array<{ userId: string; username?: string }>;
    myId?: string | null;
    busy?: boolean;
  }>(),
  {
    myId: null,
    busy: false,
  }
);

const emit = defineEmits<{
  vote: [suggestion: PlanSuggestionItem, vote: "up" | "down"];
  suggest: [];
}>();

const needed = computed(() => majorityNeeded(props.members.length));
const openSuggestions = computed(() =>
  props.suggestions.filter((s) => s.status === "open")
);
const appliedSuggestions = computed(() =>
  props.suggestions.filter((s) => s.status === "applied")
);

function describeSuggestion(suggestion: PlanSuggestionItem) {
  const payload = suggestion.payload || {};
  if (suggestion.type === "add") return `Add ${payload.stop?.name || "a place"}`;
  if (suggestion.type === "remove") return `Remove ${payload.name || "a stop"}`;
  if (suggestion.type === "replace") {
    return `Swap ${payload.old_name || "a stop"} for ${payload.place?.name || "another place"}`;
  }
  return "Change";
}
</script>

<template>
  <div class="rounded-[18px] border border-[var(--border)] bg-[var(--surface-2)] p-4">
    <div class="flex items-center justify-between gap-2">
      <div class="text-sm font-bold text-[var(--fg)]">Change suggestions</div>
      <UButton
        size="xs"
        variant="outline"
        color="neutral"
        icon="i-ph-plus-bold"
        :disabled="busy"
        @click="emit('suggest')"
      >
        Suggest a change
      </UButton>
    </div>

    <p
      v-if="openSuggestions.length === 0 && appliedSuggestions.length === 0"
      class="mt-2.5 text-sm text-[var(--muted)]"
    >
      The plan is confirmed. Propose a change and the group votes on it.
    </p>

    <div v-if="openSuggestions.length > 0" class="mt-3 space-y-2">
      <div
        v-for="suggestion in openSuggestions"
        :key="suggestion.id"
        class="flex items-center justify-between gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5"
      >
        <div class="min-w-0">
          <div class="text-sm font-semibold text-[var(--fg)] truncate">
            {{ describeSuggestion(suggestion) }}
          </div>
          <div class="text-xs text-[var(--muted)] tabular-nums">
            proposed by {{ suggestion.proposer_name || "a member" }} ·
            {{ tallySuggestionVotes(suggestion).cast }}/{{ members.length }} voted ·
            needs {{ needed }}
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <UButton
            size="xs"
            :variant="mySuggestionVote(suggestion, myId) === 'up' ? 'solid' : 'outline'"
            :color="mySuggestionVote(suggestion, myId) === 'up' ? 'success' : 'neutral'"
            :icon="
              mySuggestionVote(suggestion, myId) === 'up'
                ? 'i-ph-thumbs-up-fill'
                : 'i-ph-thumbs-up'
            "
            aria-label="Support this suggestion"
            :disabled="busy"
            @click="emit('vote', suggestion, 'up')"
          />
          <UButton
            size="xs"
            :variant="mySuggestionVote(suggestion, myId) === 'down' ? 'solid' : 'outline'"
            :color="mySuggestionVote(suggestion, myId) === 'down' ? 'error' : 'neutral'"
            :icon="
              mySuggestionVote(suggestion, myId) === 'down'
                ? 'i-ph-thumbs-down-fill'
                : 'i-ph-thumbs-down'
            "
            aria-label="Oppose this suggestion"
            :disabled="busy"
            @click="emit('vote', suggestion, 'down')"
          />
        </div>
      </div>
    </div>

    <div v-if="appliedSuggestions.length > 0" class="mt-3 space-y-1.5 border-t border-[var(--border)] pt-3">
      <div
        v-for="suggestion in appliedSuggestions"
        :key="suggestion.id"
        class="flex items-center gap-1.5 text-xs text-[var(--gerund)] font-medium"
      >
        <UIcon name="i-ph-check-bold" class="size-3.5 shrink-0" />
        <span>{{ describeSuggestion(suggestion) }} — applied by the group</span>
      </div>
    </div>
  </div>
</template>
