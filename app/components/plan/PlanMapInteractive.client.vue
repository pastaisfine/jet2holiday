<script setup lang="ts">
import { getPublicEnv } from "~/lib/runtimeEnv";
import { useGeolocation } from "~/composables/useGeolocation";

const props = defineProps<{
  day?: Record<string, any> | null;
}>();

const emit = defineEmits<{
  close: [];
}>();

const mapContainer = ref<HTMLElement | null>(null);
const mapReady = ref(false);
const mapError = ref("");

const { coords, active: geoActive, error: geoError, supported: geoSupported, toggle: toggleGeo } =
  useGeolocation();

let mapboxgl: any = null;
let map: any = null;
let stopMarkers: any[] = [];
let userMarker: any = null;

function dayBounds(day: Record<string, any> | null | undefined) {
  const pts = (day?.stops || [])
    .filter((s: any) => typeof s.lng === "number" && typeof s.lat === "number")
    .map((s: any) => [s.lng, s.lat]);
  if (pts.length === 0) return null;
  const lngs = pts.map((c: number[]) => c[0]);
  const lats = pts.map((c: number[]) => c[1]);
  return [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ] as [[number, number], [number, number]];
}

function clearStopMarkers() {
  for (const m of stopMarkers) m.remove();
  stopMarkers = [];
}

function renderDayOnMap() {
  if (!map || !mapboxgl || !mapReady.value) return;

  // Update route GeoJSON source
  const sourceId = "plan-route";
  const layerId = "plan-route-line";
  const geometry = props.day?.geometry || null;

  if (map.getSource(sourceId)) {
    if (geometry) {
      map.getSource(sourceId).setData(geometry);
    } else {
      map.getSource(sourceId).setData({ type: "FeatureCollection", features: [] });
    }
  } else if (geometry) {
    map.addSource(sourceId, { type: "geojson", data: geometry });
    map.addLayer({
      id: layerId,
      type: "line",
      source: sourceId,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": "#4A90D9",
        "line-width": 4,
        "line-opacity": 0.9,
      },
    });
  }

  // Rebuild numbered stop markers
  clearStopMarkers();
  const stops = Array.isArray(props.day?.stops) ? props.day.stops : [];
  stops.forEach((stop: any, index: number) => {
    if (typeof stop.lng !== "number" || typeof stop.lat !== "number") return;

    const el = document.createElement("div");
    el.className = "plan-pin-marker";
    el.textContent = String(index + 1);
    el.title = stop.name || `Stop ${index + 1}`;

    const popupHtml = `
      <div style="font-family: Inter, sans-serif; padding: 2px 4px;">
        <div style="font-weight: 700; font-size: 13px; color: #1a241c;">${index + 1}. ${String(stop.name || "").replace(/</g, "&lt;")}</div>
        ${stop.t ? `<div style="font-size: 11px; color: #647067; margin-top: 2px;">${stop.t}${stop.end ? ` – ${stop.end}` : ""}</div>` : ""}
      </div>
    `;

    const marker = new mapboxgl.Marker({ element: el, anchor: "center" })
      .setLngLat([stop.lng, stop.lat])
      .setPopup(new mapboxgl.Popup({ offset: 18, closeButton: false }).setHTML(popupHtml))
      .addTo(map);

    stopMarkers.push(marker);
  });

  // Fit map bounds to active day
  const bounds = dayBounds(props.day);
  if (bounds) {
    const [sw, ne] = bounds;
    if (sw[0] === ne[0] && sw[1] === ne[1]) {
      map.flyTo({ center: sw, zoom: 14, duration: 700 });
    } else {
      map.fitBounds([sw, ne], { padding: 56, duration: 700, maxZoom: 15 });
    }
  }
}

watch(
  () => props.day,
  () => {
    renderDayOnMap();
  }
);

watch(coords, (pos) => {
  if (!map || !mapboxgl) return;
  if (!pos) {
    if (userMarker) {
      userMarker.remove();
      userMarker = null;
    }
    return;
  }

  if (!userMarker) {
    const el = document.createElement("div");
    el.className = "geo-live-marker";
    el.title = "Your current location";
    el.innerHTML = `<span class="geo-live-pulse"></span><span class="geo-live-dot"></span>`;
    userMarker = new mapboxgl.Marker({ element: el, anchor: "center" })
      .setLngLat([pos.lng, pos.lat])
      .addTo(map);
  } else {
    userMarker.setLngLat([pos.lng, pos.lat]);
  }

  map.flyTo({ center: [pos.lng, pos.lat], zoom: 15, duration: 700 });
});

onMounted(async () => {
  const token = getPublicEnv().mapboxToken;
  if (!token) {
    mapError.value = "Mapbox token is not configured.";
    return;
  }
  if (!mapContainer.value) return;

  try {
    const mod = await import("mapbox-gl");
    await import("mapbox-gl/dist/mapbox-gl.css");
    mapboxgl = mod.default || mod;
    mapboxgl.accessToken = token;

    const firstStop = (props.day?.stops || []).find(
      (s: any) => typeof s.lng === "number" && typeof s.lat === "number"
    );

    map = new mapboxgl.Map({
      container: mapContainer.value,
      style: "mapbox://styles/mapbox/streets-v12",
      center: firstStop ? [firstStop.lng, firstStop.lat] : [101.7116, 3.1578],
      zoom: 13,
      attributionControl: false,
    });

    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");

    map.on("load", () => {
      mapReady.value = true;
      renderDayOnMap();
    });
  } catch (err: any) {
    mapError.value = err?.message || "Could not load interactive map.";
  }
});

onBeforeUnmount(() => {
  clearStopMarkers();
  if (userMarker) {
    userMarker.remove();
    userMarker = null;
  }
  if (map) {
    map.remove();
    map = null;
  }
});
</script>

<template>
  <div class="surface-card overflow-hidden">
    <!-- Top controls bar -->
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-3.5 py-2.5">
      <div class="flex items-center gap-2">
        <UButton
          v-if="geoSupported"
          size="xs"
          :variant="geoActive ? 'solid' : 'outline'"
          :color="geoActive ? 'primary' : 'neutral'"
          :icon="geoActive ? 'i-ph-navigation-arrow-fill' : 'i-ph-crosshair'"
          @click="toggleGeo"
        >
          {{ geoActive ? "Stop location" : "Show my location" }}
        </UButton>
        <span v-if="geoActive" class="text-xs font-medium text-[var(--gerund)]">
          Live location enabled
        </span>
      </div>

      <UButton
        size="xs"
        variant="ghost"
        color="neutral"
        icon="i-ph-x"
        @click="emit('close')"
      >
        Close map
      </UButton>
    </div>

    <UAlert
      v-if="geoError || mapError"
      color="error"
      variant="subtle"
      :description="geoError || mapError"
      class="m-3"
    />

    <div
      ref="mapContainer"
      class="relative h-[320px] w-full bg-[var(--bg-alt)] sm:h-[380px]"
    >
      <div
        v-if="!mapReady && !mapError"
        class="absolute inset-0 flex items-center justify-center text-sm text-[var(--muted)]"
      >
        Loading interactive map…
      </div>
    </div>
  </div>
</template>

<style scoped>
:deep(.plan-pin-marker) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 9999px;
  background: var(--fg);
  color: var(--surface);
  border: 2px solid #ffffff;
  font-size: 12px;
  font-weight: 700;
  box-shadow: var(--shadow-pin);
  cursor: pointer;
}

:deep(.geo-live-marker) {
  position: relative;
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
}

:deep(.geo-live-pulse) {
  position: absolute;
  inset: -6px;
  border-radius: 9999px;
  background: var(--geo-pulse);
}

:deep(.geo-live-dot) {
  position: relative;
  width: 12px;
  height: 12px;
  border-radius: 9999px;
  background: var(--geo);
  border: 2px solid #ffffff;
  box-shadow: var(--shadow-pin);
}
</style>
