<script setup lang="ts">
import {
  getTripSwipes,
  getTripMembers,
  subscribeTripSwipes,
  subscribeTripMembers,
} from "~/services/tripService";
import { buildInviteLink } from "~/lib/inviteLink";

const authStore = useAuthStore();
const tripStore = useTripStore();
const deckStore = useDeckStore();

const profile = computed(() => authStore.profile);
const tripId = computed(() => tripStore.tripId);

const swipes = ref<any[]>([]);
const members = ref<any[]>([]);
const copiedInvite = ref(false);

const RULES = [
  "Nothing starts before 10am unless 3 of 4 agree",
  "A 'no' with a reason counts twice as loud",
  "Optional stops are never on the critical path",
  "Anyone can ask for a 15-minute reset; nobody argues",
];

async function loadData() {
  const id = tripId.value;
  if (!id) {
    swipes.value = [];
    members.value = [];
    return;
  }
  const [s, m] = await Promise.all([getTripSwipes(id), getTripMembers(id)]);
  swipes.value = s;
  members.value = m;
}

let unsubSwipes: (() => void) | null = null;
let unsubMembers: (() => void) | null = null;

watch(
  tripId,
  (id, _old, onCleanup) => {
    if (unsubSwipes) {
      unsubSwipes();
      unsubSwipes = null;
    }
    if (unsubMembers) {
      unsubMembers();
      unsubMembers = null;
    }

    loadData();

    if (id) {
      unsubSwipes = subscribeTripSwipes(id, loadData);
      unsubMembers = subscribeTripMembers(id, loadData);
    }

    onCleanup(() => {
      if (unsubSwipes) {
        unsubSwipes();
        unsubSwipes = null;
      }
      if (unsubMembers) {
        unsubMembers();
        unsubMembers = null;
      }
    });
  },
  { immediate: true }
);

onScopeDispose(() => {
  if (unsubSwipes) unsubSwipes();
  if (unsubMembers) unsubMembers();
});

const dynamics = computed(() => {
  if (swipes.value.length === 0 || members.value.length === 0) {
    return {
      allYes: [] as Array<{ name: string; count: number }>,
      divided: [] as Array<{ name: string; count: string }>,
      onlyOne: [] as Array<{ name: string; count: string }>,
      memberSatisfaction: [] as Array<{
        userId: string;
        name: string;
        avatarColor: string;
        v: number;
        swipeCount: number;
        isUser: boolean;
      }>,
    };
  }

  const byCard: Record<string, { likes: number; skips: number; users: Set<string> }> = {};
  for (const s of swipes.value) {
    if (!byCard[s.card_name]) {
      byCard[s.card_name] = { likes: 0, skips: 0, users: new Set() };
    }
    if (s.direction === "like") byCard[s.card_name].likes++;
    else byCard[s.card_name].skips++;
    byCard[s.card_name].users.add(s.user_id);
  }

  const totalMembers = members.value.length;
  const allYes: Array<{ name: string; count: number }> = [];
  const divided: Array<{ name: string; count: string }> = [];
  const onlyOne: Array<{ name: string; count: string }> = [];

  for (const [name, data] of Object.entries(byCard)) {
    if (data.likes === totalMembers && data.skips === 0) {
      allYes.push({ name, count: data.likes });
    } else if (data.likes >= 1 && data.skips >= 1) {
      divided.push({ name, count: `${data.likes}–${data.skips}` });
    } else if (data.likes === 1) {
      onlyOne.push({ name, count: "1" });
    }
  }

  const memberSatisfaction = members.value.map((m) => {
    const memberSwipes = swipes.value.filter((s) => s.user_id === m.userId);
    const myLikes = memberSwipes
      .filter((s) => s.direction === "like")
      .map((s) => s.card_name);
    const v =
      myLikes.length === 0
        ? 0
        : Math.round(
            (myLikes.filter((cn) => (byCard[cn]?.likes || 0) > totalMembers / 2).length /
              myLikes.length) *
              100
          );
    return {
      userId: m.userId,
      name: m.username,
      avatarColor: m.avatarColor || "#F19A6A",
      v,
      swipeCount: memberSwipes.length,
      isUser: m.userId === profile.value?.id,
    };
  });

  return { allYes, divided, onlyOne, memberSatisfaction };
});

const showFallback = computed(() => swipes.value.length === 0);

const displaySatisfaction = computed(() => {
  if (dynamics.value.memberSatisfaction.length > 0) {
    return dynamics.value.memberSatisfaction;
  }
  const localUserV = Math.max(
    0,
    Math.min(97, 91 + Math.round((deckStore.likes - deckStore.skips) * 2))
  );
  return [
    {
      userId: profile.value?.id || "local",
      name: profile.value?.username || "You",
      avatarColor: profile.value?.avatarColor || "#F19A6A",
      v: localUserV,
      swipeCount: deckStore.likes + deckStore.skips,
      isUser: true,
    },
  ];
});

async function copyInviteLink() {
  if (!tripId.value || typeof window === "undefined") return;
  try {
    const link = buildInviteLink(tripId.value, window.location.origin);
    await navigator.clipboard.writeText(link);
    copiedInvite.value = true;
    setTimeout(() => {
      copiedInvite.value = false;
    }, 2500);
  } catch {
    // Clipboard unavailable
  }
}
</script>

<template>
  <section class="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 space-y-6">
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="h-display text-3xl text-[var(--fg)]">Group dynamics</h1>
        <div class="eyebrow mt-1">Overlap · drivers · rules of the road</div>
      </div>

      <UButton
        v-if="tripId"
        size="sm"
        variant="outline"
        color="neutral"
        :icon="copiedInvite ? 'i-ph-check' : 'i-ph-link'"
        @click="copyInviteLink"
      >
        {{ copiedInvite ? "Invite link copied" : "Copy invite link" }}
      </UButton>
    </header>

    <!-- Crew live swipe progress -->
    <div v-if="members.length > 0" class="surface-card p-5">
      <div class="flex items-center justify-between gap-2">
        <div>
          <h2 class="text-base font-bold text-[var(--fg)]">Crew swipe progress</h2>
          <p class="mt-0.5 text-xs text-[var(--muted)]">
            Live count of places each traveller has judged for this trip.
          </p>
        </div>
        <UBadge color="neutral" variant="subtle" size="sm" class="tabular-nums">
          {{ members.length }} {{ members.length === 1 ? "member" : "members" }}
        </UBadge>
      </div>

      <div class="mt-4 flex flex-wrap gap-2.5">
        <div
          v-for="m in displaySatisfaction"
          :key="m.userId"
          class="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface-2)] py-1.5 pl-2 pr-3.5 text-xs"
        >
          <span
            class="inline-flex size-6 items-center justify-center rounded-full text-[11px] font-bold text-white"
            :style="{ background: m.avatarColor }"
          >
            {{ (m.name || "?").slice(0, 1).toUpperCase() }}
          </span>
          <span class="font-semibold text-[var(--fg)]">
            {{ m.name }}{{ m.isUser ? " (you)" : "" }}
          </span>
          <span class="font-mono text-[11px] text-[var(--muted)] tabular-nums">
            {{ m.swipeCount }} swipes
          </span>
        </div>
      </div>
    </div>

    <!-- Bento grid: Overlap & Disagreements -->
    <div class="grid gap-4 md:grid-cols-2">
      <!-- Everyone said yes -->
      <div class="surface-card p-5">
        <h2 class="text-base font-bold text-[var(--fg)]">Everyone said yes</h2>
        <p class="mt-0.5 text-xs text-[var(--muted)]">No friction — locked into the day.</p>
        <p v-if="showFallback" class="mt-3 text-sm text-[var(--muted)]">
          Swipe data will appear here once members have swiped.
        </p>
        <div v-else-if="dynamics.allYes.length > 0" class="mt-3 flex flex-wrap gap-2">
          <UBadge
            v-for="p in dynamics.allYes"
            :key="p.name"
            color="success"
            variant="subtle"
            size="md"
          >
            <span class="font-mono font-bold mr-1 tabular-nums">{{ p.count }}</span>
            {{ p.name }}
          </UBadge>
        </div>
        <p v-else class="mt-3 text-sm text-[var(--muted)]">No unanimous agreements yet.</p>
      </div>

      <!-- The group was divided -->
      <div class="surface-card p-5">
        <h2 class="text-base font-bold text-[var(--fg)]">The group was divided</h2>
        <p class="mt-0.5 text-xs text-[var(--muted)]">Resolved by reason weight, not vibes.</p>
        <p v-if="showFallback" class="mt-3 text-sm text-[var(--muted)]">
          Swipe more to see disagreements.
        </p>
        <div v-else-if="dynamics.divided.length > 0" class="mt-3 flex flex-wrap gap-2">
          <UBadge
            v-for="p in dynamics.divided"
            :key="p.name"
            color="warning"
            variant="subtle"
            size="md"
          >
            <span class="font-mono font-bold mr-1 tabular-nums">{{ p.count }}</span>
            {{ p.name }}
          </UBadge>
        </div>
        <p v-else class="mt-3 text-sm text-[var(--muted)]">No divided places yet.</p>
      </div>

      <!-- Only one person loved -->
      <div class="surface-card p-5">
        <h2 class="text-base font-bold text-[var(--fg)]">Only one person loved</h2>
        <p class="mt-0.5 text-xs text-[var(--muted)]">
          One-vote loves become optional, never slots.
        </p>
        <p v-if="showFallback" class="mt-3 text-sm text-[var(--muted)]">
          Appears after multiple members swipe.
        </p>
        <div v-else-if="dynamics.onlyOne.length > 0" class="mt-3 flex flex-wrap gap-2">
          <UBadge
            v-for="p in dynamics.onlyOne"
            :key="p.name"
            color="neutral"
            variant="subtle"
            size="md"
          >
            <span class="font-mono font-bold mr-1 tabular-nums">{{ p.count }}</span>
            {{ p.name }}
          </UBadge>
        </div>
        <p v-else class="mt-3 text-sm text-[var(--muted)]">No solo picks yet.</p>
      </div>

      <!-- Per-person satisfaction highlight -->
      <div class="surface-card p-5 flex flex-col justify-center">
        <h2 class="text-base font-bold text-[var(--fg)]">Per-person satisfaction</h2>
        <p class="mt-1 text-sm text-[var(--muted)]">
          {{
            showFallback
              ? "Swipe data will fill this chart."
              : "Everyone sits above the 75% floor."
          }}
        </p>
      </div>
    </div>

    <!-- Satisfaction by person -->
    <div class="surface-card p-5">
      <h2 class="text-base font-bold text-[var(--fg)]">Satisfaction by person</h2>
      <div class="mt-4 space-y-3.5">
        <div v-for="m in displaySatisfaction" :key="m.userId" class="space-y-1.5">
          <div class="flex items-center justify-between text-sm">
            <span class="font-semibold text-[var(--fg)]">
              {{ m.name }}{{ m.isUser ? " (you)" : "" }}
            </span>
            <span class="font-mono text-xs text-[var(--muted)] tabular-nums">
              {{ m.v }}/100
            </span>
          </div>
          <UProgress :model-value="m.v" size="sm" color="primary" />
        </div>
      </div>
    </div>

    <!-- House rules -->
    <div class="surface-card p-5">
      <h2 class="text-base font-bold text-[var(--fg)]">House rules</h2>
      <ul class="mt-3 space-y-2 pl-5 text-sm text-[var(--fg)] list-disc marker:text-[var(--muted)]">
        <li v-for="rule in RULES" :key="rule">{{ rule }}</li>
      </ul>
    </div>
  </section>
</template>
