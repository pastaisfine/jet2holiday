import { defineStore } from "pinia";
import { fmtDateRange } from "~/utils/date";

const LS_KEY = "tripder-state-v1";
const getTripStorageKey = (tripId: string) => `tripder-trip-${tripId}`;
const SAVE_DEBOUNCE_MS = 250;

export interface TripStateSnapshot {
  tripId: string | null;
  dest: string;
  startDate: string | null;
  endDate: string | null;
  leader: string;
  hotel: string | null;
  flight: string | null;
  carRental: string | null;
  styleSeen: boolean;
  styleName: string;
  preferenceProfiles: Record<string, unknown>;
  activeDayIndex: number;
  pipelineCompleted: boolean;
  pipelineDest: string;
  pipelineThinFallback: boolean;
  pipelineFailureCode: string | null;
  cardsDeckId: string | null;
  invitePromptDismissed: boolean;
}

const DEFAULT_TRIP_STATE: TripStateSnapshot = {
  tripId: null,
  dest: "",
  startDate: null,
  endDate: null,
  leader: "alice",
  hotel: null,
  flight: null,
  carRental: null,
  styleSeen: false,
  styleName: "",
  preferenceProfiles: {},
  activeDayIndex: 0,
  pipelineCompleted: false,
  pipelineDest: "",
  pipelineThinFallback: false,
  pipelineFailureCode: null,
  cardsDeckId: null,
  invitePromptDismissed: false,
};

function loadInitial(): TripStateSnapshot {
  if (typeof localStorage === "undefined") return { ...DEFAULT_TRIP_STATE };
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_TRIP_STATE, ...parsed };
    }
  } catch {
    // Corrupted or unavailable storage falls back to defaults.
  }
  return { ...DEFAULT_TRIP_STATE };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSnapshot: TripStateSnapshot | null = null;

function flushSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!pendingSnapshot || typeof localStorage === "undefined") return;

  const snap = pendingSnapshot;
  pendingSnapshot = null;

  try {
    const existingRaw = localStorage.getItem(LS_KEY);
    const existing = existingRaw ? JSON.parse(existingRaw) : {};
    const merged = { ...existing, ...snap };
    const serialized = JSON.stringify(merged);
    localStorage.setItem(LS_KEY, serialized);
    if (snap.tripId) {
      localStorage.setItem(getTripStorageKey(snap.tripId), serialized);
    }
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

function scheduleSave(snap: TripStateSnapshot) {
  pendingSnapshot = snap;
  if (saveTimer) return;
  saveTimer = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushSave);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushSave();
  });
}

export const useTripStore = defineStore("trip", () => {
  const initial = loadInitial();

  const tripId = ref<string | null>(initial.tripId);
  const dest = ref<string>(initial.dest);
  const startDate = ref<string | null>(initial.startDate);
  const endDate = ref<string | null>(initial.endDate);
  const leader = ref<string>(initial.leader);
  const hotel = ref<string | null>(initial.hotel);
  const flight = ref<string | null>(initial.flight);
  const carRental = ref<string | null>(initial.carRental);
  const styleSeen = ref<boolean>(initial.styleSeen);
  const styleName = ref<string>(initial.styleName);
  const preferenceProfiles = ref<Record<string, unknown>>(initial.preferenceProfiles);
  const activeDayIndex = ref<number>(initial.activeDayIndex);
  const pipelineCompleted = ref<boolean>(initial.pipelineCompleted);
  const pipelineDest = ref<string>(initial.pipelineDest);
  const pipelineThinFallback = ref<boolean>(initial.pipelineThinFallback);
  const pipelineFailureCode = ref<string | null>(initial.pipelineFailureCode);
  const cardsDeckId = ref<string | null>(initial.cardsDeckId);
  const invitePromptDismissed = ref<boolean>(initial.invitePromptDismissed);

  const dateRangeLabel = computed(() => fmtDateRange(startDate.value, endDate.value));
  const headerLabel = computed(() => {
    const city = dest.value || "Lisbon, Portugal";
    return dateRangeLabel.value ? `${city} · ${dateRangeLabel.value}` : city;
  });

  function snapshot(): TripStateSnapshot {
    return {
      tripId: tripId.value,
      dest: dest.value,
      startDate: startDate.value,
      endDate: endDate.value,
      leader: leader.value,
      hotel: hotel.value,
      flight: flight.value,
      carRental: carRental.value,
      styleSeen: styleSeen.value,
      styleName: styleName.value,
      preferenceProfiles: preferenceProfiles.value,
      activeDayIndex: activeDayIndex.value,
      pipelineCompleted: pipelineCompleted.value,
      pipelineDest: pipelineDest.value,
      pipelineThinFallback: pipelineThinFallback.value,
      pipelineFailureCode: pipelineFailureCode.value,
      cardsDeckId: cardsDeckId.value,
      invitePromptDismissed: invitePromptDismissed.value,
    };
  }

  function applySnapshot(next: Partial<TripStateSnapshot>) {
    if ("tripId" in next) tripId.value = next.tripId ?? null;
    if ("dest" in next && next.dest !== undefined) dest.value = next.dest;
    if ("startDate" in next) startDate.value = next.startDate ?? null;
    if ("endDate" in next) endDate.value = next.endDate ?? null;
    if ("leader" in next && next.leader !== undefined) leader.value = next.leader;
    if ("hotel" in next) hotel.value = next.hotel ?? null;
    if ("flight" in next) flight.value = next.flight ?? null;
    if ("carRental" in next) carRental.value = next.carRental ?? null;
    if ("styleSeen" in next && next.styleSeen !== undefined) styleSeen.value = next.styleSeen;
    if ("styleName" in next && next.styleName !== undefined) styleName.value = next.styleName;
    if ("preferenceProfiles" in next && next.preferenceProfiles) {
      preferenceProfiles.value = next.preferenceProfiles;
    }
    if ("activeDayIndex" in next && next.activeDayIndex !== undefined) {
      activeDayIndex.value = Math.max(0, next.activeDayIndex);
    }
    if ("pipelineCompleted" in next && next.pipelineCompleted !== undefined) {
      pipelineCompleted.value = next.pipelineCompleted;
    }
    if ("pipelineDest" in next && next.pipelineDest !== undefined) {
      pipelineDest.value = next.pipelineDest;
    }
    if ("pipelineThinFallback" in next && next.pipelineThinFallback !== undefined) {
      pipelineThinFallback.value = next.pipelineThinFallback;
    }
    if ("pipelineFailureCode" in next) {
      pipelineFailureCode.value = next.pipelineFailureCode ?? null;
    }
    if ("cardsDeckId" in next) cardsDeckId.value = next.cardsDeckId ?? null;
    if ("invitePromptDismissed" in next && next.invitePromptDismissed !== undefined) {
      invitePromptDismissed.value = next.invitePromptDismissed;
    }
  }

  function persist() {
    scheduleSave(snapshot());
  }

  function update(patch: Partial<TripStateSnapshot>) {
    applySnapshot(patch);
    persist();
  }

  function updateTrip(
    id: string,
    patch: Partial<TripStateSnapshot> | ((prev: TripStateSnapshot) => Partial<TripStateSnapshot>)
  ) {
    if (tripId.value !== id) return;
    const changes = typeof patch === "function" ? patch(snapshot()) : patch;
    applySnapshot(changes);
    persist();
  }

  function setDest(value: string) {
    dest.value = value;
    persist();
  }

  function setDates(start: string | null, end: string | null) {
    startDate.value = start;
    endDate.value = end;
    persist();
  }

  function setLeader(value: string) {
    leader.value = value;
    persist();
  }

  function setTripId(id: string | null) {
    tripId.value = id;
    persist();
  }

  function setActiveDayIndex(index: number) {
    activeDayIndex.value = Math.max(0, index);
    persist();
  }

  function selectHotel(id: string | null) {
    hotel.value = id;
    persist();
  }

  function selectFlight(id: string | null) {
    flight.value = id;
    persist();
  }

  function selectCarRental(id: string | null) {
    carRental.value = id;
    persist();
  }

  function markStyleSeen(name: string) {
    styleSeen.value = true;
    styleName.value = name;
    persist();
  }

  function markPipelineCompleted(destination: string) {
    pipelineCompleted.value = true;
    pipelineDest.value = destination;
    persist();
  }

  function savePreferenceProfile(profileId: string, preferences: unknown) {
    preferenceProfiles.value = { ...preferenceProfiles.value, [profileId]: preferences };
    persist();
  }

  function resetTrip() {
    applySnapshot({ ...DEFAULT_TRIP_STATE });
    persist();
  }

  function startNewTrip() {
    flushSave();
    const keptProfiles = preferenceProfiles.value;
    applySnapshot({ ...DEFAULT_TRIP_STATE, preferenceProfiles: keptProfiles });
    persist();
  }

  function loadTrip(trip: {
    id: string;
    destination?: string;
    start_date?: string | null;
    end_date?: string | null;
  }) {
    if (!trip?.id) return;
    flushSave();

    if (tripId.value === trip.id) {
      update({
        dest: trip.destination || dest.value,
        startDate: trip.start_date || startDate.value,
        endDate: trip.end_date || endDate.value,
      });
      return;
    }

    let savedTrip: Partial<TripStateSnapshot> | null = null;
    if (typeof localStorage !== "undefined") {
      try {
        const raw = localStorage.getItem(getTripStorageKey(trip.id));
        if (raw) savedTrip = JSON.parse(raw);
      } catch {
        // Ignore parse failures.
      }
    }

    const keptProfiles = preferenceProfiles.value;
    applySnapshot({
      ...DEFAULT_TRIP_STATE,
      ...(savedTrip || {}),
      preferenceProfiles: keptProfiles,
      tripId: trip.id,
      dest: trip.destination || savedTrip?.dest || "",
      startDate: trip.start_date || savedTrip?.startDate || null,
      endDate: trip.end_date || savedTrip?.endDate || null,
    });
    persist();
  }

  return {
    tripId,
    dest,
    startDate,
    endDate,
    leader,
    hotel,
    flight,
    carRental,
    styleSeen,
    styleName,
    preferenceProfiles,
    activeDayIndex,
    pipelineCompleted,
    pipelineDest,
    pipelineThinFallback,
    pipelineFailureCode,
    cardsDeckId,
    invitePromptDismissed,
    dateRangeLabel,
    headerLabel,
    update,
    updateTrip,
    setDest,
    setDates,
    setLeader,
    setTripId,
    setActiveDayIndex,
    selectHotel,
    selectFlight,
    selectCarRental,
    markStyleSeen,
    markPipelineCompleted,
    savePreferenceProfile,
    resetTrip,
    startNewTrip,
    loadTrip,
  };
});
