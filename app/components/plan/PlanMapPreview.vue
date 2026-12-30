<script setup lang="ts">
import {
  staticMapUrl,
  dayViewport,
  stopPoints,
  projectPoint,
  MAP_PX,
} from "~/lib/pdf/mapshot";
import { getPublicEnv } from "~/lib/runtimeEnv";

const props = defineProps<{
  day?: Record<string, any> | null;
  destination?: string;
}>();

const emit = defineEmits<{
  explore: [];
}>();

const imgFailed = ref(false);

const mapboxToken = computed(() => getPublicEnv().mapboxToken || "");

const mapImageUrl = computed(() => {
  if (!props.day || !mapboxToken.value) return null;
  return staticMapUrl(props.day, { token: mapboxToken.value });
});

watch(mapImageUrl, () => {
  imgFailed.value = false;
});

const viewport = computed(() => (props.day ? dayViewport(props.day) : null));

const projectedPins = computed(() => {
  if (!props.day || !viewport.value) return [];
  return stopPoints(props.day.stops).map((pt) => {
    const px = projectPoint([pt.lng, pt.lat], viewport.value!, MAP_PX);
    return {
      index: pt.index,
      name: pt.name || `Stop ${pt.index + 1}`,
      leftPct: Math.max(4, Math.min(96, (px.x / MAP_PX.width) * 100)),
      topPct: Math.max(8, Math.min(92, (px.y / MAP_PX.height) * 100)),
    };
  });
});

const showStaticImage = computed(() => Boolean(mapImageUrl.value) && !imgFailed.value);
const stops = computed(() => (Array.isArray(props.day?.stops) ? props.day.stops : []));
const hasCoordinates = computed(() => stopPoints(stops.value).length > 0);
</script>

<template>
  <div class="surface-card overflow-hidden">
    <!-- Lightweight Static Mapbox Image (0 MB WebGL VRAM) -->
    <div v-if="showStaticImage" class="relative aspect-[600/290] w-full bg-[var(--bg-alt)]">
      <img
        :src="mapImageUrl!"
        :alt="`Route map for ${day?.title || destination || 'this day'}`"
        class="h-full w-full object-cover"
        loading="eager"
        @error="imgFailed = true"
      />

      <!-- Crisp projected stop pins -->
      <div
        v-for="pin in projectedPins"
        :key="pin.index"
        class="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
        :style="{ left: `${pin.leftPct}%`, top: `${pin.topPct}%` }"
        :title="pin.name"
      >
        <span
          class="inline-flex size-6 items-center justify-center rounded-full border-2 border-white bg-[var(--fg)] text-[11px] font-bold text-[var(--surface)] shadow-[var(--shadow-pin)] tabular-nums"
        >
          {{ pin.index + 1 }}
        </span>
      </div>

      <!-- Bottom bar with mode summary & lazy interactive map trigger -->
      <div class="absolute inset-x-3 bottom-3 flex items-center justify-between gap-2">
        <div
          class="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--fg)] shadow-[var(--shadow)] ring-1 ring-[var(--border)]"
        >
          <UIcon
            :name="day?.transport_mode === 'driving' ? 'i-ph-car' : 'i-ph-person-simple-walk'"
            class="size-3.5"
          />
          <span class="tabular-nums">
            {{ stops.length }} {{ stops.length === 1 ? "stop" : "stops" }}
            <template v-if="day?.travelMinutes"> · {{ day.travelMinutes }} min travel</template>
          </span>
        </div>

        <UButton
          size="sm"
          color="primary"
          icon="i-ph-map-trifold"
          @click="emit('explore')"
        >
          Explore interactive map
        </UButton>
      </div>
    </div>

    <!-- Editorial route summary card fallback (when no Mapbox token or route image) -->
    <div v-else class="p-4 sm:p-5">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div class="eyebrow">
            {{ day?.transport_mode === "driving" ? "Driving route" : "Walking route" }}
            <template v-if="day?.startTime && day?.endTime">
              · {{ day.startTime }} – {{ day.endTime }}
            </template>
          </div>
          <h3 class="mt-1 text-base font-bold text-[var(--fg)]">
            {{ day?.title || destination || "Day route overview" }}
          </h3>
        </div>

        <UButton
          v-if="mapboxToken && hasCoordinates"
          size="sm"
          color="primary"
          icon="i-ph-map-trifold"
          @click="emit('explore')"
        >
          Explore interactive map
        </UButton>
        <UBadge v-else color="neutral" variant="subtle" size="sm" icon="i-ph-path">
          {{ stops.length }} {{ stops.length === 1 ? "stop" : "stops" }}
        </UBadge>
      </div>

      <div v-if="stops.length > 0" class="mt-3.5 flex flex-wrap items-center gap-2">
        <template v-for="(stop, idx) in stops" :key="stop.id || idx">
          <div
            class="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--fg)]"
          >
            <span
              class="inline-flex size-4 items-center justify-center rounded-full bg-[var(--fg)] text-[10px] font-bold text-[var(--surface)] tabular-nums"
            >
              {{ idx + 1 }}
            </span>
            <span class="max-w-[160px] truncate">{{ stop.name }}</span>
          </div>
          <UIcon
            v-if="idx < stops.length - 1"
            name="i-ph-arrow-right"
            class="size-3.5 text-[var(--muted)] shrink-0"
          />
        </template>
      </div>
    </div>
  </div>
</template>
