export interface GeoCoords {
  lat: number;
  lng: number;
  accuracy: number;
}

/**
 * Private client-side geolocation tracker with automatic `onScopeDispose` cleanup.
 * Coordinates stay on-device and are never persisted or broadcast.
 */
export function useGeolocation() {
  const coords = ref<GeoCoords | null>(null);
  const active = ref(false);
  const error = ref<string | null>(null);
  const supported =
    typeof navigator !== "undefined" && "geolocation" in navigator;

  let watchId: number | null = null;

  function stop() {
    if (watchId !== null && supported) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
    active.value = false;
  }

  function start() {
    if (!supported) {
      error.value = "Geolocation is not supported by this browser.";
      return;
    }
    if (watchId !== null) return;

    error.value = null;
    active.value = true;

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        coords.value = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
        error.value = null;
      },
      (err) => {
        error.value = err.message || "Unable to read your location.";
        stop();
      },
      {
        enableHighAccuracy: true,
        maximumAge: 15_000,
        timeout: 10_000,
      }
    );
  }

  function toggle() {
    if (active.value) stop();
    else start();
  }

  onScopeDispose(() => {
    stop();
  });

  return {
    coords: readonly(coords),
    active: readonly(active),
    error: readonly(error),
    supported,
    start,
    stop,
    toggle,
  };
}
