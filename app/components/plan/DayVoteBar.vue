<script setup lang="ts">
import { tallyDayVotes, majorityNeeded, votesForDay } from "~/services/planCollaboration";

export interface TripMemberItem {
  userId: string;
  username?: string;
  avatarColor?: string;
  role?: string;
}

export interface DayVoteItem {
  user_id: string;
  day_index: number;
  vote: "up" | "down";
  reasons?: string[];
}

const props = withDefaults(
  defineProps<{
    dayIndex: number;
    votes: DayVoteItem[];
    members: TripMemberItem[];
    myId?: string | null;
    disabled?: boolean;
  }>(),
  {
    disabled: false,
    myId: null,
  }
);

const emit = defineEmits<{
  voteUp: [dayIndex: number];
  voteDown: [dayIndex: number];
}>();

const tally = computed(() => tallyDayVotes(props.votes, props.dayIndex));
const needed = computed(() => majorityNeeded(props.members.length));
const approved = computed(
  () => tally.value.cast >= needed.value && tally.value.up > tally.value.down
);
const rejected = computed(
  () => tally.value.cast >= needed.value && tally.value.down > tally.value.up
);
const dayVotesList = computed(() => votesForDay(props.votes, props.dayIndex));
const mine = computed(() => dayVotesList.value.find((v: DayVoteItem) => v.user_id === props.myId));

function memberVote(userId: string) {
  return dayVotesList.value.find((v: DayVoteItem) => v.user_id === userId) || null;
}
</script>

<template>
  <div
    class="flex flex-col gap-3 rounded-[16px] border px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    :class="[
      approved
        ? 'border-[var(--gerund)]/40 bg-[var(--gerund-soft)]'
        : rejected
          ? 'border-[var(--nom)]/40 bg-[var(--nom-soft)]'
          : 'border-[var(--border)] bg-[var(--surface-2)]',
    ]"
  >
    <div class="flex items-center gap-3 min-w-0">
      <div class="flex -space-x-1.5 shrink-0" aria-label="How the group voted">
        <span
          v-for="member in members"
          :key="member.userId"
          class="inline-flex size-7 items-center justify-center rounded-full border-2 border-[var(--surface)] text-xs font-bold transition-transform"
          :class="[
            memberVote(member.userId)
              ? 'text-white'
              : 'bg-[var(--bg-alt)] text-[var(--muted)]',
            member.userId === myId ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--surface)]' : '',
          ]"
          :style="memberVote(member.userId) ? { background: member.avatarColor || '#F19A6A' } : undefined"
          :title="`${member.username || 'Member'}${
            memberVote(member.userId)
              ? memberVote(member.userId)?.vote === 'up'
                ? ' approved'
                : ' rejected'
              : ' hasn\'t voted'
          }`"
        >
          <UIcon
            v-if="memberVote(member.userId)?.vote === 'down'"
            name="i-ph-thumbs-down-fill"
            class="size-3.5"
          />
          <UIcon
            v-else-if="memberVote(member.userId)?.vote === 'up'"
            name="i-ph-thumbs-up-fill"
            class="size-3.5"
          />
          <template v-else>
            {{ (member.username || "?").slice(0, 1).toUpperCase() }}
          </template>
        </span>
      </div>

      <div class="min-w-0">
        <div class="flex items-center gap-1.5 text-sm font-semibold text-[var(--fg)]">
          <template v-if="approved">
            <UIcon name="i-ph-check-circle-fill" class="size-4 text-[var(--gerund)] shrink-0" />
            <span>Approved</span>
          </template>
          <template v-else-if="rejected">
            <span class="text-[var(--nom)]">The group asked for a rebuild</span>
          </template>
          <template v-else-if="tally.cast === 0">
            <span>No votes yet</span>
          </template>
          <template v-else>
            <span class="tabular-nums">{{ tally.up }} up · {{ tally.down }} down — waiting on the rest</span>
          </template>
        </div>
        <div class="text-xs text-[var(--muted)] tabular-nums">
          {{ tally.cast }}/{{ members.length }} voted · needs {{ needed }}
        </div>
      </div>
    </div>

    <div class="flex items-center gap-2 shrink-0" role="group" aria-label="Vote on this day">
      <UButton
        size="sm"
        :variant="mine?.vote === 'up' ? 'solid' : 'outline'"
        :color="mine?.vote === 'up' ? 'success' : 'neutral'"
        :icon="mine?.vote === 'up' ? 'i-ph-thumbs-up-fill' : 'i-ph-thumbs-up'"
        :disabled="disabled"
        :aria-pressed="mine?.vote === 'up'"
        aria-label="Approve this day"
        @click="emit('voteUp', dayIndex)"
      >
        Like
      </UButton>
      <UButton
        size="sm"
        :variant="mine?.vote === 'down' ? 'solid' : 'outline'"
        :color="mine?.vote === 'down' ? 'error' : 'neutral'"
        :icon="mine?.vote === 'down' ? 'i-ph-thumbs-down-fill' : 'i-ph-thumbs-down'"
        :disabled="disabled"
        :aria-pressed="mine?.vote === 'down'"
        aria-label="Reject this day with reasons"
        @click="emit('voteDown', dayIndex)"
      >
        Rebuild
      </UButton>
    </div>
  </div>
</template>
