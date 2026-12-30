<script setup lang="ts">
import {
  searchFlights,
  searchHotels,
  searchVacationRentals,
} from "~/services/travelSearch";

const AIRPORT_CODES: Record<string, string> = {
  Penang: "PEN",
  "Kuala Lumpur": "KUL",
  "Kota Kinabalu": "BKI",
  Kuching: "KCH",
  Labuan: "LBU",
  Terengganu: "TGG",
  Perak: "IPH",
  Pahang: "KUA",
  Malacca: "MKZ",
  Kelantan: "KBR",
  Kedah: "AOR",
  Johor: "JHB",
};

const QUICK_CITIES = Object.keys(AIRPORT_CODES);

const CURRENCY_ITEMS = [
  { label: "MYR (RM)", value: "MYR" },
  { label: "USD ($)", value: "USD" },
  { label: "EUR (€)", value: "EUR" },
  { label: "GBP (£)", value: "GBP" },
  { label: "RMB (元)", value: "RMB" },
  { label: "THB (฿)", value: "THB" },
  { label: "JPY (¥)", value: "JPY" },
  { label: "KRW (₩)", value: "KRW" },
];

const TAB_ITEMS = [
  { label: "Flights", value: "flights", icon: "i-ph-airplane" },
  { label: "Hotels", value: "hotels", icon: "i-ph-bed" },
  { label: "Vacation rentals", value: "rentals", icon: "i-ph-house" },
];

const TRIP_TYPE_ITEMS = [
  { label: "Round trip", value: "round" },
  { label: "One way", value: "oneway" },
];

const CABIN_ITEMS = [
  { label: "Economy", value: "Economy" },
  { label: "Premium Economy", value: "Premium" },
  { label: "Business", value: "Business" },
  { label: "First", value: "First" },
];

function getUpcomingDate(daysFromNow: number) {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  return d.toISOString().split("T")[0];
}

function normalizeDate(val: string | null | undefined, fallbackDays: number) {
  if (!val) return getUpcomingDate(fallbackDays);
  try {
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return getUpcomingDate(fallbackDays);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (d < today) return getUpcomingDate(fallbackDays);
    return d.toISOString().split("T")[0];
  } catch {
    return getUpcomingDate(fallbackDays);
  }
}

function stepDateValue(currentDate: string, days: number) {
  try {
    const d = new Date(currentDate);
    d.setDate(d.getDate() + days);
    return d.toISOString().split("T")[0];
  } catch {
    return currentDate;
  }
}

const route = useRoute();
const router = useRouter();
const tripStore = useTripStore();

const initialTab = computed(() => {
  const q = String(route.query.tab || "flights");
  return q === "hotels" || q === "rentals" ? q : "flights";
});

const activeTab = ref<string>(initialTab.value);

watch(
  () => route.query.tab,
  (val) => {
    const t = String(val || "");
    if (t === "flights" || t === "hotels" || t === "rentals") {
      activeTab.value = t;
    }
  }
);

watch(activeTab, (val) => {
  if (route.query.tab !== val) {
    router.replace({ query: { ...route.query, tab: val } });
  }
});

// Shared currency
const currency = ref("MYR");

// Flights state
const tripType = ref("round");
const passengers = ref(1);
const cabinClass = ref("Economy");
const origin = ref("Penang");
const flightDest = ref(tripStore.dest || "Singapore");
const depDate = ref(normalizeDate(tripStore.startDate, 14));
const retDate = ref(normalizeDate(tripStore.endDate, 21));
const flightStopsFilter = ref<"all" | "nonstop">("all");

// Stays state (Hotels & Rentals)
const stayLocation = ref(tripStore.dest || "Gelugor, Penang");
const checkIn = ref(normalizeDate(tripStore.startDate, 7));
const checkOut = ref(normalizeDate(tripStore.endDate, 10));
const guests = ref(2);

// Filters
const activeHotelFilter = ref<"all" | "pool" | "4plus" | "fitness" | "wifi">("all");
const trackPrices = ref(false);
const savedProperties = ref<Record<string, boolean>>({});
const rentalTypeFilter = ref<"all" | "House" | "Apartment">("all");

// Results
const flights = ref<any[]>([]);
const hotels = ref<any[]>([]);
const rentals = ref<any[]>([]);
const loading = ref(false);

async function doSearchFlights() {
  loading.value = true;
  try {
    flights.value = await searchFlights({
      origin: origin.value,
      destination: flightDest.value,
      departureDate: depDate.value,
      returnDate: tripType.value === "round" ? retDate.value : "",
      adults: passengers.value,
      currency: currency.value,
      stopsFilter: flightStopsFilter.value,
    });
  } catch {
    flights.value = [];
  } finally {
    loading.value = false;
  }
}

async function doSearchHotels() {
  loading.value = true;
  try {
    hotels.value = await searchHotels({
      query: stayLocation.value,
      checkInDate: checkIn.value,
      checkOutDate: checkOut.value,
      adults: guests.value,
      currency: currency.value,
      minRating: activeHotelFilter.value === "4plus" ? 4 : 0,
      amenityFilter:
        activeHotelFilter.value === "pool"
          ? "pool"
          : activeHotelFilter.value === "wifi"
            ? "wi-fi"
            : activeHotelFilter.value === "fitness"
              ? "fitness"
              : null,
    });
  } catch {
    hotels.value = [];
  } finally {
    loading.value = false;
  }
}

async function doSearchRentals() {
  loading.value = true;
  try {
    rentals.value = await searchVacationRentals({
      query: stayLocation.value,
      checkInDate: checkIn.value,
      checkOutDate: checkOut.value,
      adults: guests.value,
      currency: currency.value,
      propertyTypeFilter: rentalTypeFilter.value,
    });
  } catch {
    rentals.value = [];
  } finally {
    loading.value = false;
  }
}

watch(
  [activeTab, currency, flightStopsFilter, activeHotelFilter, rentalTypeFilter],
  () => {
    if (activeTab.value === "flights") doSearchFlights();
    else if (activeTab.value === "hotels") doSearchHotels();
    else if (activeTab.value === "rentals") doSearchRentals();
  },
  { immediate: true }
);

function handleSelectFlight(flight: any) {
  tripStore.selectFlight({
    ...flight,
    searchDetails: {
      origin: origin.value,
      destination: flightDest.value,
      tripType: tripType.value,
      passengers: passengers.value,
      cabinClass: cabinClass.value,
      departureDate: depDate.value,
      returnDate: tripType.value === "round" ? retDate.value : "",
    },
  } as any);
  navigateTo("/travel");
}

function handleSelectHotel(hotel: any) {
  tripStore.selectHotel(hotel as any);
  navigateTo("/travel");
}

function handleSelectRental(rental: any) {
  tripStore.selectHotel({ ...rental, type: "rental" } as any);
  navigateTo("/travel");
}

function handleGoogleSearch(query: string) {
  if (typeof window === "undefined") return;
  window.open(
    `https://www.google.com/search?q=${encodeURIComponent(query)}`,
    "_blank",
    "noopener,noreferrer"
  );
}

function handleSwapAirports() {
  const prevOrigin = origin.value;
  origin.value = flightDest.value;
  flightDest.value = prevOrigin;
}

function pickQuickCity(city: string) {
  flightDest.value = AIRPORT_CODES[city] || city;
  doSearchFlights();
}

function toggleBookmark(id: string) {
  savedProperties.value = {
    ...savedProperties.value,
    [id]: !savedProperties.value[id],
  };
}
</script>

<template>
  <section class="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 space-y-5">
    <!-- Top Nav Bar: Tabs + Currency + Back -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-2">
        <UButton
          size="sm"
          variant="ghost"
          color="neutral"
          icon="i-ph-arrow-left"
          to="/travel"
          aria-label="Back to trip basics"
        />
        <UTabs
          v-model="activeTab"
          :items="TAB_ITEMS"
          :content="false"
          variant="pill"
          size="sm"
        />
      </div>

      <USelect
        v-model="currency"
        :items="CURRENCY_ITEMS"
        value-key="value"
        label-key="label"
        size="sm"
        aria-label="Currency"
        class="w-32"
      />
    </div>

    <!-- ================================================================ -->
    <!-- TAB 1: FLIGHTS                                                   -->
    <!-- ================================================================ -->
    <div v-if="activeTab === 'flights'" class="space-y-5">
      <div class="surface-card p-5 space-y-4">
        <div class="flex flex-wrap items-center gap-2.5">
          <USelect
            v-model="tripType"
            :items="TRIP_TYPE_ITEMS"
            value-key="value"
            label-key="label"
            size="sm"
            class="w-36"
          />

          <div
            class="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1 text-xs font-medium text-[var(--fg)]"
          >
            <UIcon name="i-ph-users" class="size-3.5 text-[var(--muted)]" />
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-ph-minus"
              aria-label="Decrease passengers"
              @click="passengers = Math.max(1, passengers - 1)"
            />
            <span class="tabular-nums font-semibold">
              {{ passengers }} {{ passengers === 1 ? "passenger" : "passengers" }}
            </span>
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-ph-plus"
              aria-label="Increase passengers"
              @click="passengers = Math.min(20, passengers + 1)"
            />
          </div>

          <USelect
            v-model="cabinClass"
            :items="CABIN_ITEMS"
            value-key="value"
            label-key="label"
            size="sm"
            class="w-44"
          />
        </div>

        <div class="grid gap-3 md:grid-cols-2">
          <!-- Route inputs -->
          <div class="flex items-center gap-2">
            <UInput
              v-model="origin"
              placeholder="Where from?"
              icon="i-ph-airplane-takeoff"
              class="flex-1"
              @keydown.enter="doSearchFlights"
            />
            <UButton
              size="sm"
              variant="outline"
              color="neutral"
              icon="i-ph-arrows-left-right"
              title="Swap departure and arrival"
              aria-label="Swap departure and arrival"
              @click="handleSwapAirports"
            />
            <UInput
              v-model="flightDest"
              placeholder="Where to?"
              icon="i-ph-airplane-landing"
              class="flex-1"
              @keydown.enter="doSearchFlights"
            />
          </div>

          <!-- Dates -->
          <div class="grid grid-cols-2 gap-2">
            <UInput v-model="depDate" type="date" aria-label="Departure date" />
            <UInput
              v-if="tripType === 'round'"
              v-model="retDate"
              type="date"
              aria-label="Return date"
            />
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p class="text-xs text-[var(--muted)]">
            Tip: Enter airport IATA codes (e.g. Kuala Lumpur → KUL, Penang → PEN) or pick a quick destination below.
          </p>
          <UButton
            color="primary"
            icon="i-ph-magnifying-glass"
            :loading="loading"
            @click="doSearchFlights"
          >
            {{ loading ? "Searching…" : "Explore" }}
          </UButton>
        </div>
      </div>

      <!-- Quick Destination Chips -->
      <div class="space-y-2">
        <div class="text-sm font-bold text-[var(--fg)]">
          Find cheap flights from {{ origin || "your city" }}
        </div>
        <div class="flex flex-wrap gap-1.5">
          <UButton
            v-for="city in QUICK_CITIES"
            :key="city"
            size="xs"
            :variant="flightDest === AIRPORT_CODES[city] ? 'solid' : 'outline'"
            :color="flightDest === AIRPORT_CODES[city] ? 'primary' : 'neutral'"
            @click="pickQuickCity(city)"
          >
            {{ city }}
          </UButton>
        </div>
      </div>

      <!-- Stops filter -->
      <div class="flex items-center gap-2">
        <UButton
          size="xs"
          :variant="flightStopsFilter === 'all' ? 'solid' : 'outline'"
          :color="flightStopsFilter === 'all' ? 'primary' : 'neutral'"
          @click="flightStopsFilter = 'all'"
        >
          All flights
        </UButton>
        <UButton
          size="xs"
          :variant="flightStopsFilter === 'nonstop' ? 'solid' : 'outline'"
          :color="flightStopsFilter === 'nonstop' ? 'primary' : 'neutral'"
          @click="flightStopsFilter = 'nonstop'"
        >
          Nonstop only
        </UButton>
      </div>

      <!-- Flight results -->
      <div v-if="loading" class="surface-card p-6 text-center text-sm text-[var(--muted)]">
        Searching flights…
      </div>
      <div v-else-if="flights.length === 0" class="surface-card p-6 text-center text-sm text-[var(--muted)]">
        No matching flights found. Try another route or IATA code.
      </div>
      <div v-else class="space-y-3">
        <article
          v-for="flight in flights"
          :key="flight.id"
          class="surface-card p-4 sm:p-5 space-y-3"
        >
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="text-sm font-bold text-[var(--fg)]">
                {{ flight.origin || flight.depAirport }} → {{ flight.destination || flight.arrAirport }}
              </div>
              <div class="text-xs text-[var(--muted)]">
                {{ flight.dates || `${flight.dep} — ${flight.arr}` }} · {{ flight.stops || "Nonstop" }}
              </div>
            </div>
            <div class="text-lg font-extrabold text-[var(--fg)] tabular-nums">
              {{ flight.price }}
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border)] pt-3">
            <div class="flex items-center gap-2.5">
              <img
                v-if="flight.logo"
                :src="flight.logo"
                :alt="flight.airline"
                class="size-7 rounded-md object-contain bg-white p-0.5"
              />
              <UIcon v-else name="i-ph-airplane" class="size-5 text-[var(--muted)]" />
              <div>
                <div class="text-sm font-semibold text-[var(--fg)]">{{ flight.airline }}</div>
                <div v-if="flight.flightNumber" class="eyebrow">{{ flight.flightNumber }}</div>
              </div>
            </div>

            <div class="flex items-center gap-4 text-center tabular-nums">
              <div>
                <div class="text-sm font-bold text-[var(--fg)]">{{ flight.dep }}</div>
                <div class="text-xs text-[var(--muted)]">{{ flight.depAirport }}</div>
              </div>
              <div class="flex flex-col items-center">
                <span class="text-[11px] text-[var(--muted)]">{{ flight.dur }}</span>
                <div class="my-0.5 h-px w-16 bg-[var(--border)]" />
                <span class="text-[11px] text-[var(--muted)]">{{ flight.stops }}</span>
              </div>
              <div>
                <div class="text-sm font-bold text-[var(--fg)]">{{ flight.arr }}</div>
                <div class="text-xs text-[var(--muted)]">{{ flight.arrAirport }}</div>
              </div>
            </div>

            <div class="flex items-center gap-2">
              <UButton
                size="xs"
                variant="outline"
                color="neutral"
                icon="i-ph-arrow-square-out"
                @click="handleGoogleSearch(`${flight.airline} ${flight.flightNumber || ''} ${flight.depAirport} to ${flight.arrAirport}`)"
              >
                Book
              </UButton>
              <UButton size="xs" color="primary" @click="handleSelectFlight(flight)">
                Select flight
              </UButton>
            </div>
          </div>
        </article>
      </div>
    </div>

    <!-- ================================================================ -->
    <!-- TAB 2: HOTELS                                                    -->
    <!-- ================================================================ -->
    <div v-else-if="activeTab === 'hotels'" class="space-y-4">
      <div class="surface-card p-4 sm:p-5 space-y-3">
        <div class="grid gap-3 md:grid-cols-[1.5fr_1fr_1fr_auto]">
          <UInput
            v-model="stayLocation"
            placeholder="Where are you staying?"
            icon="i-ph-magnifying-glass"
            @keydown.enter="doSearchHotels"
          />

          <div class="flex items-center gap-1">
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-ph-caret-left"
              aria-label="Previous check-in day"
              @click="checkIn = stepDateValue(checkIn, -1)"
            />
            <UInput v-model="checkIn" type="date" aria-label="Check-in date" class="flex-1" />
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-ph-caret-right"
              aria-label="Next check-in day"
              @click="checkIn = stepDateValue(checkIn, 1)"
            />
          </div>

          <div class="flex items-center gap-1">
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-ph-caret-left"
              aria-label="Previous check-out day"
              @click="checkOut = stepDateValue(checkOut, -1)"
            />
            <UInput v-model="checkOut" type="date" aria-label="Check-out date" class="flex-1" />
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-ph-caret-right"
              aria-label="Next check-out day"
              @click="checkOut = stepDateValue(checkOut, 1)"
            />
          </div>

          <UButton color="primary" :loading="loading" @click="doSearchHotels">
            Search
          </UButton>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <UButton
              size="xs"
              :variant="activeHotelFilter === 'all' ? 'solid' : 'outline'"
              :color="activeHotelFilter === 'all' ? 'primary' : 'neutral'"
              icon="i-ph-sliders-horizontal"
              @click="activeHotelFilter = 'all'"
            >
              All filters
            </UButton>
            <UButton
              size="xs"
              :variant="activeHotelFilter === 'pool' ? 'solid' : 'outline'"
              :color="activeHotelFilter === 'pool' ? 'primary' : 'neutral'"
              @click="activeHotelFilter = activeHotelFilter === 'pool' ? 'all' : 'pool'"
            >
              Pool
            </UButton>
            <UButton
              size="xs"
              :variant="activeHotelFilter === '4plus' ? 'solid' : 'outline'"
              :color="activeHotelFilter === '4plus' ? 'primary' : 'neutral'"
              @click="activeHotelFilter = activeHotelFilter === '4plus' ? 'all' : '4plus'"
            >
              4+ rating
            </UButton>
            <UButton
              size="xs"
              :variant="activeHotelFilter === 'fitness' ? 'solid' : 'outline'"
              :color="activeHotelFilter === 'fitness' ? 'primary' : 'neutral'"
              @click="activeHotelFilter = activeHotelFilter === 'fitness' ? 'all' : 'fitness'"
            >
              Fitness center
            </UButton>
            <UButton
              size="xs"
              :variant="activeHotelFilter === 'wifi' ? 'solid' : 'outline'"
              :color="activeHotelFilter === 'wifi' ? 'primary' : 'neutral'"
              @click="activeHotelFilter = activeHotelFilter === 'wifi' ? 'all' : 'wifi'"
            >
              Free Wi-Fi
            </UButton>
          </div>

          <div class="flex items-center gap-4">
            <div class="inline-flex items-center gap-1.5 text-xs text-[var(--fg)]">
              <UIcon name="i-ph-users" class="size-3.5 text-[var(--muted)]" />
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-ph-minus"
                @click="guests = Math.max(1, guests - 1)"
              />
              <span class="tabular-nums font-semibold">{{ guests }} {{ guests === 1 ? "guest" : "guests" }}</span>
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-ph-plus"
                @click="guests = Math.min(20, guests + 1)"
              />
            </div>

            <UCheckbox v-model="trackPrices" label="Track prices" />
          </div>
        </div>
      </div>

      <div class="text-xs font-medium text-[var(--muted)]">
        near {{ stayLocation }} · {{ hotels.length }} results
      </div>

      <div v-if="loading" class="surface-card p-6 text-center text-sm text-[var(--muted)]">
        Searching hotels…
      </div>
      <div v-else-if="hotels.length === 0" class="surface-card p-6 text-center text-sm text-[var(--muted)]">
        No hotels matched your filters.
      </div>
      <div v-else class="space-y-3">
        <article
          v-for="hotel in hotels"
          :key="hotel.id"
          class="surface-card overflow-hidden flex flex-col sm:flex-row"
        >
          <div class="relative h-44 w-full shrink-0 bg-[var(--bg-alt)] sm:h-auto sm:w-52">
            <img
              :src="hotel.img || '/images/alfama.jpg'"
              :alt="hotel.name"
              loading="lazy"
              class="h-full w-full object-cover"
            />
            <UBadge
              v-if="hotel.dealBadge"
              color="success"
              variant="solid"
              size="xs"
              class="absolute top-2.5 left-2.5"
            >
              {{ hotel.dealBadge }}
            </UBadge>
            <UButton
              size="xs"
              variant="solid"
              color="neutral"
              :icon="savedProperties[hotel.id] ? 'i-ph-bookmark-simple-fill' : 'i-ph-bookmark-simple'"
              aria-label="Save hotel"
              class="absolute top-2.5 right-2.5"
              @click="toggleBookmark(hotel.id)"
            />
          </div>

          <div class="flex flex-1 flex-col justify-between gap-3 p-4 sm:flex-row">
            <div class="min-w-0 space-y-1.5">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-base font-bold text-[var(--fg)]">{{ hotel.name }}</h3>
                <span class="inline-flex items-center gap-1 text-xs font-semibold text-[var(--fg)] tabular-nums">
                  {{ hotel.rate }}
                  <UIcon name="i-ph-star-fill" class="size-3.5 text-[var(--accent-deep)]" />
                  <span class="text-[var(--muted)] font-normal">({{ hotel.reviews }})</span>
                </span>
              </div>
              <div class="text-xs text-[var(--muted)]">{{ hotel.area }}</div>
              <div v-if="hotel.amenities?.length" class="flex flex-wrap gap-1.5 pt-1">
                <UBadge
                  v-for="(am, i) in hotel.amenities.slice(0, 4)"
                  :key="i"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                >
                  {{ am }}
                </UBadge>
              </div>
            </div>

            <div class="flex items-center justify-between gap-2 sm:flex-col sm:items-end sm:justify-between shrink-0">
              <div class="text-lg font-extrabold text-[var(--fg)] tabular-nums">
                {{ hotel.price }}
              </div>
              <div class="flex items-center gap-1.5">
                <UButton
                  size="xs"
                  variant="outline"
                  color="neutral"
                  icon="i-ph-arrow-square-out"
                  @click="handleGoogleSearch(hotel.name)"
                >
                  View details
                </UButton>
                <UButton size="xs" color="primary" @click="handleSelectHotel(hotel)">
                  Select
                </UButton>
              </div>
            </div>
          </div>
        </article>
      </div>
    </div>

    <!-- ================================================================ -->
    <!-- TAB 3: VACATION RENTALS                                          -->
    <!-- ================================================================ -->
    <div v-else class="space-y-4">
      <div class="surface-card p-4 sm:p-5 space-y-3">
        <div class="grid gap-3 md:grid-cols-[1.5fr_1fr_1fr_auto]">
          <UInput
            v-model="stayLocation"
            placeholder="Where to stay?"
            icon="i-ph-magnifying-glass"
            @keydown.enter="doSearchRentals"
          />

          <UInput v-model="checkIn" type="date" aria-label="Check-in date" />
          <UInput v-model="checkOut" type="date" aria-label="Check-out date" />

          <UButton color="primary" :loading="loading" @click="doSearchRentals">
            Search
          </UButton>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <UButton
              size="xs"
              :variant="rentalTypeFilter === 'all' ? 'solid' : 'outline'"
              :color="rentalTypeFilter === 'all' ? 'primary' : 'neutral'"
              icon="i-ph-sliders-horizontal"
              @click="rentalTypeFilter = 'all'"
            >
              All filters
            </UButton>
            <UButton
              size="xs"
              :variant="rentalTypeFilter === 'House' ? 'solid' : 'outline'"
              :color="rentalTypeFilter === 'House' ? 'primary' : 'neutral'"
              @click="rentalTypeFilter = rentalTypeFilter === 'House' ? 'all' : 'House'"
            >
              Houses
            </UButton>
            <UButton
              size="xs"
              :variant="rentalTypeFilter === 'Apartment' ? 'solid' : 'outline'"
              :color="rentalTypeFilter === 'Apartment' ? 'primary' : 'neutral'"
              @click="rentalTypeFilter = rentalTypeFilter === 'Apartment' ? 'all' : 'Apartment'"
            >
              Apartments
            </UButton>
          </div>

          <div class="inline-flex items-center gap-1.5 text-xs text-[var(--fg)]">
            <UIcon name="i-ph-users" class="size-3.5 text-[var(--muted)]" />
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-ph-minus"
              @click="guests = Math.max(1, guests - 1)"
            />
            <span class="tabular-nums font-semibold">{{ guests }} {{ guests === 1 ? "guest" : "guests" }}</span>
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-ph-plus"
              @click="guests = Math.min(20, guests + 1)"
            />
          </div>
        </div>
      </div>

      <div class="text-xs font-medium text-[var(--muted)]">
        {{ stayLocation }} · {{ rentals.length }} results
      </div>

      <div v-if="loading" class="surface-card p-6 text-center text-sm text-[var(--muted)]">
        Searching vacation rentals…
      </div>
      <div v-else-if="rentals.length === 0" class="surface-card p-6 text-center text-sm text-[var(--muted)]">
        No vacation rentals matched your filters.
      </div>
      <div v-else class="space-y-3">
        <article
          v-for="rental in rentals"
          :key="rental.id"
          class="surface-card overflow-hidden flex flex-col sm:flex-row"
        >
          <div class="relative h-44 w-full shrink-0 bg-[var(--bg-alt)] sm:h-auto sm:w-52">
            <img
              :src="rental.img || '/images/alfama.jpg'"
              :alt="rental.name"
              loading="lazy"
              class="h-full w-full object-cover"
            />
            <UButton
              size="xs"
              variant="solid"
              color="neutral"
              :icon="savedProperties[rental.id] ? 'i-ph-bookmark-simple-fill' : 'i-ph-bookmark-simple'"
              aria-label="Save rental"
              class="absolute top-2.5 right-2.5"
              @click="toggleBookmark(rental.id)"
            />
          </div>

          <div class="flex flex-1 flex-col justify-between gap-3 p-4 sm:flex-row">
            <div class="min-w-0 space-y-1.5">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-base font-bold text-[var(--fg)]">{{ rental.name }}</h3>
                <span class="inline-flex items-center gap-1 text-xs font-semibold text-[var(--fg)] tabular-nums">
                  {{ rental.rate }}
                  <UIcon name="i-ph-star-fill" class="size-3.5 text-[var(--accent-deep)]" />
                  <span class="text-[var(--muted)] font-normal">({{ rental.reviews }})</span>
                </span>
              </div>
              <div class="text-xs text-[var(--muted)]">{{ rental.area }}</div>
              <div v-if="rental.specs" class="text-xs text-[var(--fg)]">
                {{ rental.specs.propertyType || "Home" }} ·
                Sleeps {{ rental.specs.sleeps || 2 }} ·
                {{ rental.specs.bedrooms || 1 }} bedroom ·
                {{ rental.specs.bathrooms || 1 }} bath
              </div>
              <div v-if="rental.amenities?.length" class="flex flex-wrap gap-1.5 pt-1">
                <UBadge
                  v-for="(am, i) in rental.amenities.slice(0, 4)"
                  :key="i"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                >
                  {{ am }}
                </UBadge>
              </div>
            </div>

            <div class="flex items-center justify-between gap-2 sm:flex-col sm:items-end sm:justify-between shrink-0">
              <div class="text-lg font-extrabold text-[var(--fg)] tabular-nums">
                {{ rental.price }}
              </div>
              <div class="flex items-center gap-1.5">
                <UButton
                  size="xs"
                  variant="outline"
                  color="neutral"
                  icon="i-ph-arrow-square-out"
                  @click="handleGoogleSearch(rental.name)"
                >
                  View details
                </UButton>
                <UButton size="xs" color="primary" @click="handleSelectRental(rental)">
                  Select
                </UButton>
              </div>
            </div>
          </div>
        </article>
      </div>
    </div>
  </section>
</template>
