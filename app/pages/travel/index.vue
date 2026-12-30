<script setup lang="ts">
import { HOTELS, FLIGHTS } from "~/data/travel";

const tripStore = useTripStore();

const hotelPicked = computed<Record<string, any> | null>(() => {
  const raw = tripStore.hotel as any;
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  return HOTELS.find((h) => h.id === raw) || null;
});

const flightPicked = computed<Record<string, any> | null>(() => {
  const raw = tripStore.flight as any;
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  return FLIGHTS.find((f) => f.id === raw) || null;
});

const bothPicked = computed(() => Boolean(hotelPicked.value && flightPicked.value));

function openBookingSearch(query: string) {
  if (typeof window === "undefined") return;
  window.open(
    `https://www.google.com/search?q=${encodeURIComponent(query)}`,
    "_blank",
    "noopener,noreferrer"
  );
}
</script>

<template>
  <section class="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 space-y-6">
    <header>
      <h1 class="h-display text-3xl text-[var(--fg)]">Trip basics</h1>
      <div class="eyebrow mt-1">
        {{
          tripStore.dest
            ? `Planning travel for ${tripStore.dest}`
            : "As the leader, pick the stay & the flight."
        }}
      </div>
    </header>

    <div class="space-y-4">
      <!-- Where you'll stay -->
      <div class="surface-card p-5 space-y-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-bold text-[var(--fg)]">Where you'll stay</h2>
          <span class="eyebrow">
            {{
              hotelPicked
                ? hotelPicked.type === "rental"
                  ? "Vacation rental"
                  : "Hotel picked"
                : "none picked"
            }}
          </span>
        </div>

        <div
          v-if="hotelPicked"
          class="flex flex-col gap-4 sm:flex-row sm:items-center"
        >
          <img
            :src="hotelPicked.img || '/images/alfama.jpg'"
            :alt="hotelPicked.name"
            class="h-24 w-full shrink-0 rounded-[14px] object-cover bg-[var(--bg-alt)] photo-frame sm:w-28"
          />

          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-base font-bold text-[var(--fg)]">{{ hotelPicked.name }}</span>
              <UBadge color="neutral" variant="subtle" size="xs">
                {{ hotelPicked.type === "rental" ? "Rental" : "Hotel" }}
              </UBadge>
            </div>
            <div class="text-xs text-[var(--muted)]">
              <template v-if="hotelPicked.rate">★ {{ hotelPicked.rate }} · </template>
              {{ hotelPicked.area || hotelPicked.note || "Selected property" }}
            </div>
            <div v-if="hotelPicked.amenities?.length" class="flex flex-wrap gap-1.5 pt-1">
              <UBadge
                v-for="(am, i) in hotelPicked.amenities.slice(0, 3)"
                :key="i"
                color="neutral"
                variant="outline"
                size="xs"
              >
                {{ am }}
              </UBadge>
            </div>
          </div>

          <div class="flex items-center justify-between gap-3 sm:flex-col sm:items-end shrink-0">
            <div class="text-base font-extrabold text-[var(--fg)] tabular-nums">
              {{ hotelPicked.price }}
            </div>
            <div class="flex items-center gap-1.5">
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-ph-arrow-square-out"
                @click="openBookingSearch(hotelPicked.name)"
              >
                Book
              </UButton>
              <UButton
                size="xs"
                variant="outline"
                color="neutral"
                to="/travel/search?tab=hotels"
              >
                Change
              </UButton>
            </div>
          </div>
        </div>

        <div
          v-else
          class="flex flex-col items-start justify-between gap-4 rounded-[16px] border border-dashed border-[var(--border)] bg-[var(--surface-2)] p-4 sm:flex-row sm:items-center"
        >
          <div class="flex items-center gap-3.5">
            <div class="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-[var(--bg-alt)] text-[var(--fg)]">
              <UIcon name="i-ph-bed-duotone" class="size-6" />
            </div>
            <div>
              <h3 class="text-sm font-bold text-[var(--fg)]">No stay selected yet</h3>
              <p class="text-xs text-[var(--muted)]">
                Search hotels and vacation rentals with live rates
              </p>
            </div>
          </div>

          <UButton
            color="primary"
            trailing-icon="i-ph-arrow-right"
            to="/travel/search?tab=hotels"
          >
            Set stays
          </UButton>
        </div>
      </div>

      <!-- Getting there -->
      <div class="surface-card p-5 space-y-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-bold text-[var(--fg)]">Getting there</h2>
          <span class="eyebrow">{{ flightPicked ? "Flight picked" : "none picked" }}</span>
        </div>

        <div
          v-if="flightPicked"
          class="flex flex-col gap-4 sm:flex-row sm:items-center"
        >
          <div
            class="flex h-20 w-full shrink-0 items-center justify-center overflow-hidden rounded-[14px] bg-[var(--bg-alt)] photo-frame sm:w-28"
          >
            <img
              v-if="flightPicked.img || flightPicked.logo"
              :src="flightPicked.img || flightPicked.logo"
              :alt="flightPicked.airline || flightPicked.name"
              :class="
                flightPicked.logo && !flightPicked.img
                  ? 'h-12 w-12 object-contain'
                  : 'h-full w-full object-cover'
              "
            />
            <UIcon v-else name="i-ph-airplane" class="size-7 text-[var(--muted)]" />
          </div>

          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-base font-bold text-[var(--fg)]">
                {{ flightPicked.airline || flightPicked.name }}
              </span>
              <UBadge v-if="flightPicked.flightNumber" color="neutral" variant="subtle" size="xs">
                {{ flightPicked.flightNumber }}
              </UBadge>
            </div>
            <div class="text-xs text-[var(--muted)] tabular-nums">
              <template v-if="flightPicked.dep && flightPicked.arr">
                {{ flightPicked.dep }} → {{ flightPicked.arr }} ·
              </template>
              <template v-if="flightPicked.dur">{{ flightPicked.dur }} · </template>
              {{ flightPicked.stops || "Nonstop" }}
            </div>
            <div v-if="flightPicked.dates" class="pt-1">
              <UBadge color="neutral" variant="outline" size="xs">
                {{ flightPicked.dates }}
              </UBadge>
            </div>
          </div>

          <div class="flex items-center justify-between gap-3 sm:flex-col sm:items-end shrink-0">
            <div class="text-base font-extrabold text-[var(--fg)] tabular-nums">
              {{ flightPicked.price }}
            </div>
            <div class="flex items-center gap-1.5">
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-ph-arrow-square-out"
                @click="
                  openBookingSearch(
                    `${flightPicked.airline || flightPicked.name} ${flightPicked.flightNumber || ''} flights`
                  )
                "
              >
                Book
              </UButton>
              <UButton
                size="xs"
                variant="outline"
                color="neutral"
                to="/travel/search?tab=flights"
              >
                Change
              </UButton>
            </div>
          </div>
        </div>

        <div
          v-else
          class="flex flex-col items-start justify-between gap-4 rounded-[16px] border border-dashed border-[var(--border)] bg-[var(--surface-2)] p-4 sm:flex-row sm:items-center"
        >
          <div class="flex items-center gap-3.5">
            <div class="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-[var(--bg-alt)] text-[var(--fg)]">
              <UIcon name="i-ph-airplane-duotone" class="size-6" />
            </div>
            <div>
              <h3 class="text-sm font-bold text-[var(--fg)]">No flights selected yet</h3>
              <p class="text-xs text-[var(--muted)]">
                Search round-trip and one-way flights with real-time fares
              </p>
            </div>
          </div>

          <UButton
            color="primary"
            trailing-icon="i-ph-arrow-right"
            to="/travel/search?tab=flights"
          >
            Set flights
          </UButton>
        </div>
      </div>
    </div>

    <!-- Bottom status / proceed -->
    <div v-if="bothPicked">
      <UButton
        block
        size="lg"
        color="primary"
        trailing-icon="i-ph-arrow-right"
        to="/plan"
      >
        Looks good — back to the plan
      </UButton>
    </div>
    <div
      v-else
      class="rounded-[14px] border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3 text-center"
    >
      <span class="eyebrow">
        {{
          !hotelPicked && !flightPicked
            ? "Select both a stay and a flight to proceed"
            : !hotelPicked
              ? "Almost ready: pick a stay to continue"
              : "Almost ready: pick a flight to continue"
        }}
      </span>
    </div>
  </section>
</template>
