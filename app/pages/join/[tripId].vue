<script setup lang="ts">
import { getDeckCards, getTrip, getTripDeckId, joinTrip } from "~/services/tripService";
import { fmtDateRange } from "~/utils/date";

definePageMeta({
  layout: "auth",
});

const route = useRoute();
const authStore = useAuthStore();
const tripStore = useTripStore();
const deckStore = useDeckStore();
const supabase = useSupabase();

const tripId = computed(() => String(route.params.tripId || ""));

const trip = shallowRef<any>(null);
const hostName = ref("");
const loadingTrip = ref(true);
const joining = ref(false);
const error = ref("");
const notFound = ref(false);

let joiningKey: string | null = null;

const dateRange = computed(() =>
  trip.value ? fmtDateRange(trip.value.start_date, trip.value.end_date) : ""
);

watch(
  tripId,
  async (id, _prev, onCleanup) => {
    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });

    if (!id) {
      notFound.value = true;
      loadingTrip.value = false;
      return;
    }

    loadingTrip.value = true;
    notFound.value = false;
    error.value = "";

    const fetched = await getTrip(id);
    if (cancelled) return;

    if (!fetched) {
      notFound.value = true;
      loadingTrip.value = false;
      return;
    }

    trip.value = fetched;

    if (fetched.leader_id) {
      const { data } = await supabase
        .from("profiles")
        .select("username")
        .eq("id", fetched.leader_id)
        .maybeSingle();
      if (!cancelled) {
        hostName.value = data?.username || "the trip leader";
      }
    }

    if (!cancelled) {
      loadingTrip.value = false;
    }
  },
  { immediate: true }
);

watchEffect(async () => {
  const userId = authStore.session?.user?.id;
  const currentTrip = trip.value;
  const id = tripId.value;

  if (authStore.loading || loadingTrip.value || !currentTrip || !userId || !id) return;

  const key = `${id}:${userId}`;
  if (joiningKey === key) return;
  joiningKey = key;

  joining.value = true;
  error.value = "";

  try {
    const { trip: joinedTrip } = await joinTrip({ tripId: id, userId });
    const effectiveTrip = joinedTrip || currentTrip;
    tripStore.loadTrip(effectiveTrip);

    const deckId = await getTripDeckId(id);
    const sharedCards = deckId ? await getDeckCards(deckId) : [];

    const { data: existingSwipes } = await supabase
      .from("swipes")
      .select("id")
      .eq("trip_id", id)
      .eq("user_id", userId)
      .limit(1);

    if (existingSwipes && existingSwipes.length > 0) {
      const sameDeck = Boolean(deckId) && tripStore.cardsDeckId === deckId;
      if (sameDeck) {
        deckStore.appendGeneratedCards(sharedCards);
      } else {
        deckStore.setAddedCards(sharedCards);
      }

      tripStore.updateTrip(id, (curr) => ({
        cardsDeckId: deckId || null,
        pipelineCompleted: sharedCards.length > 0 || curr.pipelineCompleted,
        pipelineDest: effectiveTrip?.destination || "Lisbon, Portugal",
      }));

      await navigateTo("/hub", { replace: true });
      return;
    }

    deckStore.resetCounters();
    deckStore.setAddedCards(sharedCards);

    tripStore.updateTrip(id, {
      cardsDeckId: deckId || null,
      pipelineCompleted: sharedCards.length > 0,
      pipelineDest: effectiveTrip?.destination || "Lisbon, Portugal",
      pipelineThinFallback: false,
    });

    const { data: profileRow } = await supabase
      .from("profiles")
      .select("preferences_completed")
      .eq("id", userId)
      .maybeSingle();

    if (profileRow?.preferences_completed !== true) {
      await navigateTo({ path: "/setup/step3", query: { joinTripId: id } }, { replace: true });
    } else {
      await navigateTo("/swipe", { replace: true });
    }
  } catch (err: any) {
    error.value = err?.message || "Failed to join trip.";
    joining.value = false;
    if (joiningKey === key) joiningKey = null;
  }
});
</script>

<template>
  <section class="mx-auto flex min-h-[calc(100dvh-3.5rem)] w-full max-w-md flex-col justify-center px-4 py-10">
    <!-- Loading -->
    <div
      v-if="loadingTrip || authStore.loading"
      class="flex flex-col items-center gap-3 text-center"
    >
      <UIcon name="i-ph-circle-notch-bold" class="size-6 animate-spin text-[var(--muted)]" />
      <p class="eyebrow">Loading trip…</p>
    </div>

    <!-- Not found -->
    <div v-else-if="notFound" class="surface-card p-6 text-center flex flex-col gap-4">
      <div class="text-xl font-medium tracking-[-0.03em] text-[var(--fg)]">
        jet2<strong class="font-extrabold">holiday</strong>
      </div>
      <div>
        <h1 class="h-display text-2xl text-[var(--fg)]">Invite link not found</h1>
        <p class="mt-1.5 text-sm text-[var(--muted)]">
          This invite link may have expired or been removed.
        </p>
      </div>
      <UButton block size="lg" color="primary" to="/">
        Back to home
      </UButton>
    </div>

    <!-- Authenticated: auto-joining -->
    <div v-else-if="authStore.session?.user?.id" class="flex flex-col items-center gap-4 text-center">
      <UAlert
        v-if="error"
        color="error"
        variant="subtle"
        icon="i-ph-warning-circle-bold"
        :description="error"
        class="w-full text-left"
      />
      <template v-else>
        <UIcon name="i-ph-circle-notch-bold" class="size-6 animate-spin text-[var(--fg)]" />
        <p class="eyebrow">{{ joining ? "Joining workspace…" : "Checking your access…" }}</p>
      </template>
    </div>

    <!-- Unauthenticated: trip preview + sign-in / register -->
    <div v-else class="flex flex-col gap-5">
      <div class="text-center">
        <div class="text-2xl font-medium tracking-[-0.03em] text-[var(--fg)]">
          jet2<strong class="font-extrabold">holiday</strong>
        </div>
        <h1 class="h-display mt-3 text-2xl text-[var(--fg)]">You're invited!</h1>
        <p class="mt-1.5 text-sm text-[var(--muted)]">
          {{
            hostName
              ? `${hostName} invited you to plan a trip together.`
              : "You've been invited to a shared trip workspace."
          }}
        </p>
      </div>

      <div class="surface-card p-6 flex flex-col gap-2.5">
        <p class="eyebrow">Trip workspace</p>
        <div class="h-display text-2xl text-[var(--fg)]">
          {{ trip?.destination || "Destination" }}
        </div>
        <div v-if="dateRange" class="text-sm font-medium tabular-nums text-[var(--muted)]">
          {{ dateRange }}
        </div>
        <div v-if="hostName" class="text-sm text-[var(--muted)]">
          Hosted by <strong class="font-semibold text-[var(--fg)]">{{ hostName }}</strong>
        </div>
        <p class="mt-1 text-sm leading-relaxed text-[var(--muted)]">
          Swipe places, and let the group's votes build a shared itinerary everyone actually agrees
          on.
        </p>
      </div>

      <div class="flex flex-col gap-2.5">
        <UButton
          block
          size="xl"
          color="primary"
          :to="{ path: '/login', query: { returnTo: `/join/${tripId}` } }"
        >
          Sign in to join
        </UButton>
        <UButton
          block
          size="xl"
          color="neutral"
          variant="outline"
          :to="{ path: '/register', query: { returnTo: `/join/${tripId}` } }"
        >
          Create account &amp; join
        </UButton>
      </div>
    </div>
  </section>
</template>
