<script setup lang="ts">
import type { Card } from "~/stores/deck";
import { searchPlaces } from "~/services/placesAutocomplete";

export interface PlacePrediction {
  placeId: string;
  mainText: string;
  secondaryText?: string;
  description?: string;
  mapImageUrl?: string;
}

const open = defineModel<boolean>("open", { default: false });

const emit = defineEmits<{
  add: [card: Card];
}>();

const query = ref("");
const results = ref<PlacePrediction[]>([]);
const selected = ref<PlacePrediction | null>(null);
const loading = ref(false);
const error = ref("");

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let searchSeq = 0;

function resetState() {
  query.value = "";
  results.value = [];
  selected.value = null;
  loading.value = false;
  error.value = "";
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

watch(open, (isOpen) => {
  if (!isOpen) resetState();
});

onBeforeUnmount(() => {
  if (debounceTimer) clearTimeout(debounceTimer);
});

function handleQueryInput(value: string) {
  const seq = ++searchSeq;
  query.value = value;
  selected.value = null;
  error.value = "";

  if (debounceTimer) clearTimeout(debounceTimer);

  if (value.trim().length < 2) {
    results.value = [];
    loading.value = false;
    return;
  }

  debounceTimer = setTimeout(async () => {
    loading.value = true;
    try {
      const predictions = await searchPlaces(value);
      if (seq === searchSeq) {
        results.value = predictions as PlacePrediction[];
      }
    } catch (err: unknown) {
      if (seq === searchSeq && (err as Error)?.name !== "AbortError") {
        error.value = (err as Error)?.message || "Search failed";
        results.value = [];
      }
    } finally {
      if (seq === searchSeq) loading.value = false;
    }
  }, 350);
}

function selectPrediction(item: PlacePrediction) {
  selected.value = item;
  query.value = item.mainText;
  results.value = [];
}

function confirmAdd() {
  if (!selected.value) return;
  const pick = selected.value;
  const card: Card = {
    id: `user-${pick.placeId}`,
    name: pick.mainText,
    area: pick.secondaryText || "Custom location",
    cat: ["Custom"],
    // Left undefined/null deliberately: the autocomplete proxy returns no category,
    // so the swipe records the gap honestly without inventing a category signal.
    category: undefined,
    cost: "—",
    img: pick.mapImageUrl || "/images/alfama.jpg",
    blurb: pick.description || pick.secondaryText || "User-added place",
    likeR: ["User-added location"],
    noR: [],
    detail: [pick.description || pick.mainText],
  };

  emit("add", card);
  open.value = false;
}
</script>

<template>
  <UDrawer v-model:open="open" title="Add a place" description="Search Google Maps to add a location to your swipe deck.">
    <template #content>
      <div class="mx-auto w-full max-w-lg px-5 pt-4 pb-8">
        <div class="eyebrow">Custom stop</div>
        <h3 class="h-display mt-1 text-2xl text-[var(--fg)]">Add a place</h3>
        <p class="mt-1 text-sm text-[var(--muted)]">
          Search Google Maps to add a location to your swipe deck.
        </p>

        <div class="mt-4">
          <UInput
            :model-value="query"
            icon="i-ph-magnifying-glass-bold"
            placeholder="Search places, cafes, landmarks..."
            size="lg"
            :loading="loading"
            autofocus
            @update:model-value="(val) => handleQueryInput(String(val ?? ''))"
          />
        </div>

        <UAlert
          v-if="error"
          color="error"
          variant="subtle"
          icon="i-ph-warning-circle-bold"
          :description="error"
          class="mt-3"
        />

        <!-- Search results -->
        <div
          v-if="!loading && results.length > 0 && !selected"
          class="mt-3 max-h-60 divide-y divide-[var(--border)] overflow-y-auto rounded-[16px] border border-[var(--border)] bg-[var(--surface-2)]"
        >
          <button
            v-for="item in results"
            :key="item.placeId"
            type="button"
            class="flex w-full flex-col items-start gap-0.5 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-alt)] cursor-pointer"
            @click="selectPrediction(item)"
          >
            <span class="text-sm font-semibold text-[var(--fg)]">{{ item.mainText }}</span>
            <span v-if="item.secondaryText" class="text-xs text-[var(--muted)]">
              {{ item.secondaryText }}
            </span>
          </button>
        </div>

        <p
          v-else-if="!loading && results.length === 0 && query.trim().length >= 2 && !selected && !error"
          class="mt-3 text-center text-xs text-[var(--muted)]"
        >
          No places found for "{{ query }}".
        </p>

        <!-- Selected preview -->
        <div
          v-if="selected"
          class="mt-4 overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--surface-2)] p-3.5"
        >
          <div class="eyebrow">Selected place</div>
          <div class="mt-1 text-base font-bold text-[var(--fg)]">{{ selected.mainText }}</div>
          <div v-if="selected.secondaryText" class="text-xs text-[var(--muted)]">
            {{ selected.secondaryText }}
          </div>
          <img
            v-if="selected.mapImageUrl"
            :src="selected.mapImageUrl"
            alt="Map preview"
            class="mt-3 h-36 w-full rounded-[12px] object-cover photo-frame"
          >
          <div
            v-else
            class="mt-3 grid h-24 w-full place-items-center rounded-[12px] border border-dashed border-[var(--border)] text-xs text-[var(--muted)]"
          >
            No map preview available
          </div>
        </div>

        <div class="mt-6 flex items-center gap-2.5">
          <UButton color="neutral" variant="outline" size="lg" class="flex-1" @click="open = false">
            Cancel
          </UButton>
          <UButton
            color="primary"
            size="lg"
            class="flex-1"
            icon="i-ph-plus-bold"
            :disabled="!selected"
            @click="confirmAdd"
          >
            Add to deck
          </UButton>
        </div>
      </div>
    </template>
  </UDrawer>
</template>
