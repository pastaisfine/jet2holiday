import { getPublicEnv } from "../lib/runtimeEnv";

// Optimization API's documented ceiling on coordinates per request.
const OPTIMIZE_MAX_COORDS = 12;

function coordsParam(coordinates) {
  return coordinates.map((c) => `${c.lng},${c.lat}`).join(";");
}

function mapLegs(legs) {
  return (legs || []).map((leg) => ({
    distanceMeters: Number.isFinite(leg.distance) ? leg.distance : 0,
    durationSec: Number.isFinite(leg.duration) ? leg.duration : 0,
  }));
}

export async function getDirections(coordinates) {
  const token = getPublicEnv().mapboxToken;
  if (!token || coordinates.length < 2) return null;

  const url = `https://api.mapbox.com/directions/v5/mapbox/walking/${coordsParam(coordinates)}?geometries=geojson&access_token=${token}`;

  try {
    const res = await fetch(url);
    const data = await res.json();
    if (data.routes && data.routes[0]) {
      return data.routes[0].geometry;
    }
  } catch (err) {
    console.error("Mapbox Directions error:", err);
  }
  return null;
}

/**
 * Fetches the route for one day's ordered stops (used for 2-stop days or
 * manual user reorders where stop order must be preserved).
 */
export async function getDayRoute(coordinates, profile = "walking") {
  const token = getPublicEnv().mapboxToken;
  if (!token || coordinates.length < 2) return null;

  const url =
    `https://api.mapbox.com/directions/v5/mapbox/${profile}/${coordsParam(coordinates)}` +
    `?geometries=geojson&overview=full&annotations=distance,duration&access_token=${token}`;

  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route) return null;

    return {
      geometry: route.geometry || null,
      legs: mapLegs(route.legs),
    };
  } catch (err) {
    console.error("Mapbox day route error:", err);
    return null;
  }
}

/**
 * Optimizes stop order AND extracts full-route `geometry` and `legs` directly
 * from Mapbox Optimization API (`trips[0]`) in a single HTTP request,
 * eliminating the redundant follow-up `directions/v5` call.
 *
 * @param {{lat: number, lng: number}[]} coordinates
 * @param {"walking"|"driving"} profile
 * @returns {Promise<{order: number[], geometry: object|null, legs: {distanceMeters: number, durationSec: number}[]}|null>}
 */
export async function optimizeDayRoute(coordinates, profile = "walking") {
  const token = getPublicEnv().mapboxToken;
  if (!token || coordinates.length < 3 || coordinates.length > OPTIMIZE_MAX_COORDS) {
    return null;
  }

  const url =
    `https://api.mapbox.com/optimized-trips/v1/mapbox/${profile}/${coordsParam(coordinates)}` +
    `?roundtrip=false&source=first&destination=last&geometries=geojson&overview=full&annotations=distance,duration&access_token=${token}`;

  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const waypoints = data?.waypoints;
    const trip = data?.trips?.[0];
    if (!Array.isArray(waypoints) || waypoints.length !== coordinates.length || !trip) {
      return null;
    }

    const order = waypoints
      .map((waypoint, inputIndex) => ({
        inputIndex,
        position: Number.isFinite(waypoint.waypoint_index) ? waypoint.waypoint_index : inputIndex,
      }))
      .sort((a, b) => a.position - b.position)
      .map((entry) => entry.inputIndex);

    if (order.length !== coordinates.length) return null;

    return {
      order,
      geometry: trip.geometry || null,
      legs: mapLegs(trip.legs),
    };
  } catch (err) {
    console.error("Mapbox optimization error:", err);
    return null;
  }
}

/** Backwards-compatible wrapper returning just the optimized index order. */
export async function optimizeDayOrder(coordinates, profile = "walking") {
  const result = await optimizeDayRoute(coordinates, profile);
  return result ? result.order : null;
}
