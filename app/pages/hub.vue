<script setup lang="ts">
import { CARD_DATA } from "~/data/cards";
import { FLIGHTS, HOTELS } from "~/data/travel";
import { buildInviteLink } from "~/lib/inviteLink";
import { getTripPreferenceSummaries } from "~/services/preference";
import { getTripTasks, subscribeTripTasks } from "~/services/tasks";
import {
  getTripMembers,
  getTripSwipes,
  subscribeTripMembers,
  subscribeTripSwipes,
} from "~/services/tripService";
import { dayCount, fmtDateRange } from "~/utils/date";

const FALLBACK_CARD_IDS = new Set((CARD_DATA as Array<{ id: string }>).map((c) => c.id));
const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const REALTIME_DEBOUNCE_MS = 350;

function hubDayLabel(dateValue?: string) {
  if (!dateValue) return "Day";
  const date = new Date(`${String(dateValue).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "Day";
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${month}.${day} ${DAYS_SHORT[date.getDay()]}`;
}

function getShortHotelName(name?: string) {
  if (!name) return "";
  const lower = name.toLowerCase();
  if (lower.startsWith("costa mahkota")) return "Costa Mahkota";
  if (lower.startsWith("doubletree")) return "DoubleTree";
  if (lower.startsWith("casa del rio")) return "Casa Del Rio";
  if (lower.startsWith("holiday inn")) return "Holiday Inn";
  if (lower.startsWith("swiss-garden")) return "Swiss-Garden";
  return name.split(" ").slice(0, 2).join(" ");
}

function getHotelBookingUrl(hotelName?: string) {
  if (!hotelName) return "https://www.google.com/travel/hotels";
  return `https://www.google.com/travel/search?q=${encodeURIComponent(hotelName)}`;
}

function getFlightBookingUrl(flight: any) {
  const search = flight?.searchDetails;
  if (!search?.origin || !search?.destination) {
    const flightName = flight?.airline || flight?.name;
    return flightName
      ? `https://www.google.com/travel/flights?q=${encodeURIComponent(flightName)}`
      : "https://www.google.com/travel/flights";
  }

  const {
    origin,
    destination,
    tripType,
    passengers,
    cabinClass,
    departureDate,
    returnDate,
  } = search;

  const cabinMap: Record<string, string> = {
    Economy: "economy",
    Premium: "premium economy",
    Business: "business class",
    First: "first class",
  };
  const cabin = cabinMap[cabinClass] || "economy";

  let query = `Flights from ${origin} to ${destination} on ${departureDate || ""}`;
  if (tripType === "round" && returnDate) {
    query += ` returning ${returnDate}`;
  } else {
    query += " one way";
  }
  query += ` for ${passengers || 1} ${passengers === 1 ? "adult" : "adults"} in ${cabin}`;

  return `https://www.google.com/travel/flights?q=${encodeURIComponent(query)}`;
}

const authStore = useAuthStore();
const tripStore = useTripStore();
const deckStore = useDeckStore();
const planStore = usePlanStore();

const members = shallowRef<any[]>([]);
const swipes = shallowRef<any[]>([]);
const summaries = shallowRef<any[]>([]);
const tasks = shallowRef<any[]>([]);
const inviteModalOpen = ref(false);

const hotelPicked = computed(() => {
  const h = tripStore.hotel as any;
  return typeof h === "object" && h ? h : HOTELS.find((item: any) => item.id === h);
});

const flightPicked = computed(() => {
  const f = tripStore.flight as any;
  return typeof f === "object" && f ? f : FLIGHTS.find((item: any) => item.id === f);
});

const dateRange = computed(() => fmtDateRange(tripStore.startDate, tripStore.endDate));
const hasTripDates = computed(() => Boolean(tripStore.startDate && tripStore.endDate));
const days = computed(() =>
  hasTripDates.value ? dayCount(tripStore.startDate, tripStore.endDate) : null
);

const generatedCount = computed(
  () => (deckStore.addedCards || []).filter((c) => !FALLBACK_CARD_IDS.has(c.id)).length
);
const deckCount = computed(() =>
  generatedCount.value > 0 ? generatedCount.value : CARD_DATA.length
);

const swipePrompt = computed(() =>
  hasTripDates.value
    ? `${deckCount.value} places, ~${Math.max(2, Math.round(deckCount.value / 5))} minutes. Swipe right for want, left for skip — the AI learns from the pattern.`
    : `${deckCount.value} sample places for now. Add your dates and we'll find the right number for your trip.`
);

const validated = computed(() => planStore.plan?.validated_plan || null);
const planDays = computed(() => validated.value?.days || []);
const confirmedAt = computed(() => validated.value?.confirmed_at || null);
const planInFlight = computed(
  () =>
    planStore.phase === "planning" ||
    planStore.phase === "loading" ||
    planStore.phase === "scheduling"
);

const swipedUserIds = computed(() => {
  const ids = new Set<string>();
  for (const s of swipes.value) ids.add(s.user_id);
  return ids;
});

const mySwipeRows = computed(() =>
  swipes.value.filter((s) => s.user_id === authStore.profile?.id)
);

const displayLikes = computed(() =>
  deckStore.likes + deckStore.skips > 0
    ? deckStore.likes
    : mySwipeRows.value.filter((s) => s.direction === "like").length
);
const displaySkips = computed(() =>
  deckStore.likes + deckStore.skips > 0
    ? deckStore.skips
    : mySwipeRows.value.filter((s) => s.direction === "skip").length
);
const mineDone = computed(() => displayLikes.value + displaySkips.value > 0);

const totalMembers = computed(() => members.value.length);
const doneCount = computed(
  () => members.value.filter((m) => swipedUserIds.value.has(m.userId)).length
);
const effectiveDoneCount = computed(() =>
  mineDone.value && authStore.profile?.id && !swipedUserIds.value.has(authStore.profile.id)
    ? doneCount.value + 1
    : doneCount.value
);
const effectiveTotalMembers = computed(() => totalMembers.value || 1);
const alignmentPercent = computed(() =>
  Math.round((effectiveDoneCount.value / effectiveTotalMembers.value) * 100)
);

const summaryUserIds = computed(() => new Set(summaries.value.map((s) => s.user_id)));
const profilesReady = computed(
  () => members.value.filter((m) => summaryUserIds.value.has(m.userId)).length
);
const allProfilesReady = computed(
  () => members.value.length > 0 && profilesReady.value >= members.value.length
);

const isLeader = computed(() =>
  members.value.some((m) => m.userId === authStore.profile?.id && m.role === "leader")
);
const leaderName = computed(
  () => members.value.find((m) => m.role === "leader")?.username || "the trip creator"
);
const includedMembers = computed(() => new Set(planStore.plan?.included_members || []));
const planBuilt = computed(
  () => planStore.plan?.status === "ready" || planStore.plan?.status === "confirmed"
);
const canBuild = computed(() => isLeader.value && profilesReady.value >= 1);

const doneTasksCount = computed(
  () => tasks.value.filter((t) => t.status === "done").length
);

const inviteLink = computed(() => buildInviteLink(tripStore.tripId));

async function loadMembers(targetTripId: string) {
  const result = await getTripMembers(targetTripId);
  if (tripStore.tripId === targetTripId) {
    members.value = result;
  }
}

async function loadSwipesAndSummaries(targetTripId: string) {
  const [swipeRows, profSummaries] = await Promise.all([
    getTripSwipes(targetTripId),
    getTripPreferenceSummaries(targetTripId),
  ]);
  if (tripStore.tripId === targetTripId) {
    swipes.value = swipeRows;
    summaries.value = profSummaries;
  }
}

async function loadTasks(targetTripId: string) {
  const rows = await getTripTasks(targetTripId);
  if (tripStore.tripId === targetTripId) {
    tasks.value = rows;
  }
}

// Debounced Realtime subscriptions with strict cleanup on tripId change and scope disposal.
const activeUnsubs: Array<() => void> = [];
let membersTimer: ReturnType<typeof setTimeout> | null = null;
let swipesTimer: ReturnType<typeof setTimeout> | null = null;
let tasksTimer: ReturnType<typeof setTimeout> | null = null;

function teardownRealtime() {
  if (membersTimer) {
    clearTimeout(membersTimer);
    membersTimer = null;
  }
  if (swipesTimer) {
    clearTimeout(swipesTimer);
    swipesTimer = null;
  }
  if (tasksTimer) {
    clearTimeout(tasksTimer);
    tasksTimer = null;
  }
  while (activeUnsubs.length > 0) {
    const unsub = activeUnsubs.pop();
    try {
      unsub?.();
    } catch {
      // Ignore already-closed channel cleanup errors.
    }
  }
}

watch(
  () => tripStore.tripId,
  (id, _prev, onCleanup) => {
    teardownRealtime();

    if (!id) {
      members.value = [];
      swipes.value = [];
      summaries.value = [];
      tasks.value = [];
      return;
    }

    planStore.loadPlan(id);
    loadMembers(id);
    loadSwipesAndSummaries(id);
    loadTasks(id);

    const scheduleMembers = () => {
      if (membersTimer) clearTimeout(membersTimer);
      membersTimer = setTimeout(() => {
        membersTimer = null;
        loadMembers(id);
      }, REALTIME_DEBOUNCE_MS);
    };

    const scheduleSwipes = () => {
      if (swipesTimer) clearTimeout(swipesTimer);
      swipesTimer = setTimeout(() => {
        swipesTimer = null;
        loadSwipesAndSummaries(id);
      }, REALTIME_DEBOUNCE_MS);
    };

    const scheduleTasks = () => {
      if (tasksTimer) clearTimeout(tasksTimer);
      tasksTimer = setTimeout(() => {
        tasksTimer = null;
        loadTasks(id);
      }, REALTIME_DEBOUNCE_MS);
    };

    activeUnsubs.push(
      subscribeTripMembers(id, scheduleMembers),
      subscribeTripSwipes(id, scheduleSwipes),
      subscribeTripTasks(id, scheduleTasks)
    );

    onCleanup(teardownRealtime);
  },
  { immediate: true }
);

onScopeDispose(teardownRealtime);
onBeforeUnmount(teardownRealtime);

function buildPlan() {
  if (!tripStore.tripId) return;
  planStore.startPlan({ tripId: tripStore.tripId });
  navigateTo("/plan");
}

function openExternal(url: string) {
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
</script>

<template>
  <section class="mx-auto w-full max-w-4xl px-4 py-5 sm:px-6 flex flex-col gap-5">
    <!-- Photo-led Destination Hero -->
    <div class="relative h-56 sm:h-64 w-full overflow-hidden rounded-[24px] border border-[var(--border)] photo-frame">
      <img
        src="/images/miradouro-santa-luzia.jpg"
        :alt="tripStore.dest || 'Destination'"
        class="size-full object-cover"
      >
      <div
        class="absolute inset-0"
        style="background: linear-gradient(180deg, rgba(20, 32, 22, 0.12) 0%, rgba(20, 32, 22, 0.72) 100%)"
      />
      <div class="absolute inset-x-5 bottom-5 flex flex-col gap-2.5">
        <h1 class="h-display text-2xl sm:text-3xl text-[var(--on-photo)]">
          {{ tripStore.dest || "Lisbon, Portugal" }}
        </h1>
        <div class="flex flex-wrap items-center gap-2">
          <span
            v-if="dateRange"
            class="rounded-full bg-[var(--fg)] px-3 py-1 text-xs font-semibold tabular-nums text-[var(--surface)]"
          >
            {{ dateRange }}
          </span>
          <span
            v-if="days != null"
            class="rounded-full bg-[var(--fg)] px-3 py-1 text-xs font-semibold tabular-nums text-[var(--surface)]"
          >
            {{ days }} {{ days === 1 ? "day" : "days" }}
          </span>
          <span
            class="rounded-full bg-[var(--accent)] px-3 py-1 text-xs font-semibold tabular-nums text-[var(--accent-ink)]"
          >
            {{ effectiveTotalMembers }} {{ effectiveTotalMembers === 1 ? "member" : "members" }}
          </span>
        </div>
      </div>
    </div>

    <!-- Main Content Grid -->
    <div class="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <!-- Primary Column -->
      <div class="flex flex-col gap-5 lg:col-span-7">
        <!-- 1. Shared Plan / Confirmed Itinerary -->
        <section v-if="confirmedAt && validated" class="surface-card p-5 sm:p-6 flex flex-col gap-5">
          <div class="flex items-center justify-between gap-3">
            <div>
              <p class="eyebrow">Itinerary</p>
              <h2 class="h-display mt-0.5 text-xl text-[var(--fg)]">Confirmed itinerary</h2>
            </div>
            <UButton color="neutral" variant="outline" size="sm" to="/plan">
              View map
            </UButton>
          </div>

          <div class="flex flex-col gap-6">
            <div v-for="planDay in planDays" :key="planDay.day_index" class="flex flex-col gap-3">
              <div class="flex items-baseline gap-2">
                <span class="font-mono text-xs font-bold tabular-nums text-[var(--fg)]">
                  {{ hubDayLabel(planDay.date) }}
                </span>
                <span class="text-sm text-[var(--muted)]">{{ planDay.title }}</span>
                <UIcon
                  v-if="planDay.overflow"
                  name="i-ph-warning-circle-bold"
                  class="size-4 text-[var(--warn)]"
                />
              </div>

              <div class="flex flex-col">
                <div
                  v-for="(stop, idx) in planDay.stops"
                  :key="stop.id"
                  class="flex gap-3.5"
                >
                  <div class="flex w-14 flex-col items-center">
                    <span
                      class="rounded-[8px] border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--fg)]"
                    >
                      {{ stop.t }}
                    </span>
                    <div
                      v-if="idx < planDay.stops.length - 1"
                      class="my-1.5 w-0.5 flex-1 min-h-5 rounded-full bg-[var(--border)]"
                    />
                  </div>
                  <div
                    class="flex-1 pt-0.5 text-sm font-medium text-[var(--fg)]"
                    :class="idx < planDay.stops.length - 1 ? 'pb-5' : ''"
                  >
                    {{ stop.name }}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section
          v-else-if="planInFlight"
          class="rounded-[20px] border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 flex flex-col gap-4"
        >
          <div class="flex items-center gap-2">
            <UIcon name="i-ph-circle-notch-bold" class="size-4 animate-spin text-[var(--fg)]" />
            <h2 class="h-display text-lg text-[var(--fg)]">
              {{ planStore.phase === "scheduling" ? "Plotting the route…" : "Building your shared plan…" }}
            </h2>
          </div>
          <p class="text-sm leading-relaxed text-[var(--muted)]">
            {{
              planStore.phase === "scheduling"
                ? "Mapbox is ordering each day and the scheduler is setting the times."
                : "The Group Planner is comparing everyone's summaries and finding the compromises."
            }}
          </p>
          <UButton block size="lg" color="primary" to="/plan">
            View progress
          </UButton>
        </section>

        <section
          v-else-if="validated"
          class="surface-card p-5 sm:p-6 flex flex-col gap-4"
        >
          <div>
            <p class="eyebrow">Ready to review</p>
            <h2 class="h-display mt-0.5 text-xl text-[var(--fg)]">Your shared plan is ready</h2>
          </div>
          <p class="text-sm leading-relaxed text-[var(--muted)]">
            {{ planDays.length }} {{ planDays.length === 1 ? "day" : "days" }} balanced from
            everyone's swipes, routed and timed.
          </p>
          <UButton block size="lg" color="primary" to="/plan">
            View shared plan
          </UButton>
        </section>

        <section
          v-else
          class="rounded-[20px] border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 flex flex-col gap-4"
        >
          <div class="flex items-center gap-2">
            <UIcon name="i-ph-sparkle-fill" class="size-4.5 text-[var(--accent-deep)]" />
            <h2 class="h-display text-lg text-[var(--fg)]">The group plan</h2>
          </div>
          <p class="text-sm leading-relaxed text-[var(--muted)]">
            {{
              allProfilesReady
                ? "Everyone's travel style is ready. Build the shared itinerary the whole group can review."
                : profilesReady > 0
                  ? `${profilesReady} of ${effectiveTotalMembers} travel styles ready. You can build now with whoever has finished — the rest can still view and vote on the plan.`
                  : "No travel styles are ready yet. A member's style unlocks once they finish swiping and review it."
            }}
          </p>

          <UAlert
            v-if="planStore.error"
            color="error"
            variant="subtle"
            icon="i-ph-warning-circle-bold"
            :description="planStore.error"
          />

          <UButton
            v-if="isLeader"
            block
            size="lg"
            color="primary"
            :disabled="!canBuild"
            @click="buildPlan"
          >
            {{
              profilesReady === 0
                ? "Waiting for the first traveller"
                : allProfilesReady
                  ? "Build the group plan"
                  : `Build with ${profilesReady} of ${effectiveTotalMembers} ready`
            }}
          </UButton>
          <UButton v-else block size="lg" color="primary" disabled>
            Waiting for {{ leaderName }}
          </UButton>
        </section>

        <!-- 2. Your Turn / Swipe Status -->
        <section
          class="rounded-[20px] border p-5 sm:p-6 flex flex-col gap-4"
          :class="
            mineDone
              ? 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow)]'
              : 'border-[var(--fg)] bg-[var(--fg)] text-[var(--surface)] shadow-[var(--shadow)]'
          "
        >
          <div>
            <h2 class="h-display text-xl">
              {{ mineDone ? "Your preferences saved" : "Your turn to swipe" }}
            </h2>
            <p
              class="mt-1.5 text-sm leading-relaxed"
              :class="mineDone ? 'text-[var(--muted)]' : 'opacity-85'"
            >
              {{
                mineDone
                  ? `${displayLikes} liked, ${displaySkips} skipped. We're tuning the itinerary to your taste.`
                  : swipePrompt
              }}
            </p>
          </div>

          <div v-if="mineDone && tripStore.styleSeen && tripStore.styleName" class="flex">
            <span
              class="inline-flex items-center rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-1 text-xs font-semibold text-[var(--fg)]"
            >
              Style: {{ tripStore.styleName }}
            </span>
          </div>

          <UButton
            v-if="mineDone"
            block
            size="lg"
            color="primary"
            to="/style"
          >
            {{ tripStore.styleSeen ? "Review My Swipes" : "Reveal My Travel Style" }}
          </UButton>
          <NuxtLink
            v-else
            to="/swipe"
            class="inline-flex h-11 w-full items-center justify-center rounded-full bg-[var(--surface)] px-5 text-sm font-semibold text-[var(--fg)] transition-opacity hover:opacity-90"
          >
            Start Swiping
          </NuxtLink>
        </section>

        <!-- 3. Shared Tasks -->
        <section class="surface-card p-5 sm:p-6 flex flex-col gap-4">
          <div class="flex items-center justify-between gap-3">
            <div>
              <p class="eyebrow">Checklist</p>
              <h2 class="h-display mt-0.5 text-xl text-[var(--fg)]">Shared tasks</h2>
            </div>
            <div class="flex items-center gap-2">
              <span
                class="rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--fg)]"
              >
                {{ doneTasksCount }} / {{ tasks.length }}
              </span>
              <UButton color="neutral" variant="outline" size="xs" to="/tasks">
                Open
              </UButton>
            </div>
          </div>

          <p v-if="tasks.length === 0" class="py-2 text-sm text-[var(--muted)]">
            No tasks yet. Ask the agent on the Tasks screen to create some.
          </p>

          <ul v-else class="divide-y divide-[var(--border)]">
            <li
              v-for="task in tasks"
              :key="task.id"
              class="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
            >
              <span
                class="grid size-5 shrink-0 place-items-center rounded-full border-2"
                :class="
                  task.status === 'done'
                    ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--surface)]'
                    : 'border-[var(--border)] bg-transparent'
                "
              >
                <UIcon v-if="task.status === 'done'" name="i-ph-check-bold" class="size-3" />
              </span>
              <span
                class="min-w-0 flex-1 text-sm"
                :class="
                  task.status === 'done'
                    ? 'line-through text-[var(--muted)]'
                    : 'font-medium text-[var(--fg)]'
                "
              >
                {{ task.title }}
              </span>
              <span v-if="task.assignedToName" class="shrink-0 text-xs text-[var(--muted)]">
                {{ task.assignedToName }}
              </span>
            </li>
          </ul>
        </section>
      </div>

      <!-- Secondary Column -->
      <div class="flex flex-col gap-5 lg:col-span-5">
        <!-- 4. Group Alignment (Top-level flat card) -->
        <section class="surface-card p-5 sm:p-6 flex flex-col gap-4">
          <div>
            <p class="eyebrow">Crew status</p>
            <h2 class="h-display mt-0.5 text-xl text-[var(--fg)]">Group alignment</h2>
            <p class="mt-1 text-xs tabular-nums text-[var(--muted)]">
              {{ effectiveDoneCount }} of {{ effectiveTotalMembers }} swiped · {{ profilesReady }}
              of {{ effectiveTotalMembers }} profiles ready
            </p>
          </div>

          <div class="flex gap-3 overflow-x-auto pb-1">
            <template v-if="members.length > 0">
              <div
                v-for="m in members"
                :key="m.userId"
                class="flex min-w-16 flex-col items-center text-center"
              >
                <div
                  class="grid size-12 place-items-center rounded-full text-base font-bold"
                  :class="
                    swipedUserIds.has(m.userId) || (m.userId === authStore.profile?.id && mineDone)
                      ? 'text-[var(--surface)]'
                      : 'border-2 border-dashed border-[var(--border)] bg-[var(--bg)] text-[var(--muted)]'
                  "
                  :style="{
                    backgroundColor:
                      swipedUserIds.has(m.userId) || (m.userId === authStore.profile?.id && mineDone)
                        ? m.avatarColor || '#F19A6A'
                        : undefined,
                    opacity:
                      planBuilt && includedMembers.size > 0 && !includedMembers.has(m.userId)
                        ? 0.55
                        : 1,
                  }"
                >
                  {{
                    (m.userId === authStore.profile?.id
                      ? authStore.profile?.username || m.username
                      : m.username
                    )
                      .slice(0, 1)
                      .toUpperCase()
                  }}
                </div>
                <span class="mt-2 max-w-20 truncate text-xs font-medium text-[var(--fg)]">
                  {{
                    m.userId === authStore.profile?.id
                      ? `${authStore.profile?.username || m.username} (you)`
                      : m.username
                  }}
                </span>
                <span
                  class="mt-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em]"
                  :class="
                    planBuilt && includedMembers.size > 0 && !includedMembers.has(m.userId)
                      ? 'bg-[var(--muted)] text-[var(--surface)]'
                      : summaryUserIds.has(m.userId)
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                        : 'text-[var(--muted)]'
                  "
                >
                  {{
                    planBuilt && includedMembers.size > 0 && !includedMembers.has(m.userId)
                      ? "Not in plan"
                      : summaryUserIds.has(m.userId)
                        ? "Profiled"
                        : swipedUserIds.has(m.userId) ||
                            (m.userId === authStore.profile?.id && mineDone)
                          ? "Swiped"
                          : "Waiting"
                  }}
                </span>
              </div>
            </template>

            <div v-else class="flex min-w-16 flex-col items-center text-center">
              <div
                class="grid size-12 place-items-center rounded-full text-base font-bold"
                :class="
                  mineDone
                    ? 'bg-[#F19A6A] text-[var(--surface)]'
                    : 'border-2 border-dashed border-[var(--border)] bg-[var(--bg)] text-[var(--muted)]'
                "
              >
                {{ (authStore.profile?.username || "Y").slice(0, 1).toUpperCase() }}
              </div>
              <span class="mt-2 text-xs font-medium text-[var(--fg)]">
                {{ authStore.profile?.username || "You" }}
              </span>
              <span
                class="mt-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em]"
                :class="
                  mineDone
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--muted)]'
                "
              >
                {{ mineDone ? "Ready" : "Waiting" }}
              </span>
            </div>
          </div>

          <UProgress :model-value="alignmentPercent" :max="100" color="warning" size="sm" />

          <UButton
            v-if="inviteLink"
            block
            color="neutral"
            variant="outline"
            icon="i-ph-users-three-bold"
            @click="inviteModalOpen = true"
          >
            Invite More Friends
          </UButton>
        </section>

        <!-- 5. Trip Basics -->
        <section class="surface-card p-5 sm:p-6 flex flex-col gap-4">
          <div>
            <p class="eyebrow">Logistics</p>
            <h2 class="h-display mt-0.5 text-xl text-[var(--fg)]">Trip basics</h2>
            <p class="mt-1 text-xs text-[var(--muted)]">
              Logistics and bookings for the group.
            </p>
          </div>

          <div class="flex flex-col gap-2.5">
            <div
              class="flex items-start justify-between gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--bg)] p-3.5"
            >
              <span class="text-sm font-medium text-[var(--fg)]">Stay</span>
              <div class="flex flex-col items-end gap-2 text-right">
                <span
                  class="text-sm"
                  :class="hotelPicked ? 'font-medium text-[var(--fg)]' : 'text-[var(--muted)]'"
                >
                  {{ getShortHotelName(hotelPicked?.name) || "No accommodation picked" }}
                </span>
                <UButton
                  size="xs"
                  color="neutral"
                  variant="outline"
                  icon="i-ph-arrow-square-out-bold"
                  @click="openExternal(getHotelBookingUrl(hotelPicked?.name))"
                >
                  Book now
                </UButton>
              </div>
            </div>

            <div
              class="flex items-start justify-between gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--bg)] p-3.5"
            >
              <span class="text-sm font-medium text-[var(--fg)]">Flight</span>
              <div class="flex flex-col items-end gap-2 text-right">
                <span
                  class="text-sm"
                  :class="flightPicked ? 'font-medium text-[var(--fg)]' : 'text-[var(--muted)]'"
                >
                  {{ flightPicked?.name || "No outbound flight picked" }}
                </span>
                <UButton
                  size="xs"
                  color="neutral"
                  variant="outline"
                  icon="i-ph-arrow-square-out-bold"
                  @click="openExternal(getFlightBookingUrl(flightPicked))"
                >
                  Book now
                </UButton>
              </div>
            </div>
          </div>

          <UButton block color="neutral" variant="outline" to="/travel">
            Manage Bookings
          </UButton>
        </section>
      </div>
    </div>

    <HubInviteCrewModal
      v-model:open="inviteModalOpen"
      :link="inviteLink"
      @dismiss="inviteModalOpen = false"
    />
  </section>
</template>
