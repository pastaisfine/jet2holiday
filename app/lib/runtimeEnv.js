/**
 * Unified public environment reader supporting both Nuxt runtimeConfig
 * (`NUXT_PUBLIC_*`) and legacy Vite env vars (`VITE_*`), while remaining
 * safe to import in standalone Vitest unit tests without Nuxt runtime.
 */

let injectedConfig = null;

export function setRuntimeEnv(publicConfig) {
  injectedConfig = publicConfig || null;
}

function nuxtPublicConfig() {
  if (injectedConfig) return injectedConfig;
  if (typeof globalThis !== "undefined" && globalThis.__NUXT__?.config?.public) {
    return globalThis.__NUXT__.config.public;
  }
  return null;
}

function readEnv(nuxtKey, envKey) {
  const pub = nuxtPublicConfig();
  if (pub && pub[nuxtKey]) return pub[nuxtKey];
  const env = typeof import.meta !== "undefined" ? import.meta.env || {} : {};
  return env[`NUXT_PUBLIC_${envKey}`] || env[`VITE_${envKey}`] || "";
}

export function getPublicEnv() {
  const supabaseUrl = readEnv("supabaseUrl", "SUPABASE_URL");
  const supabaseAnonKey = readEnv("supabaseAnonKey", "SUPABASE_ANON_KEY");
  const mapboxToken = readEnv("mapboxToken", "MAPBOX_TOKEN");
  const siteUrl = readEnv("siteUrl", "SITE_URL");

  return {
    supabaseUrl,
    supabaseAnonKey,
    mapboxToken,
    siteUrl,
    placesProxyUrl:
      readEnv("placesProxyUrl", "PLACES_PROXY_URL") ||
      (supabaseUrl ? `${supabaseUrl}/functions/v1/places-autocomplete` : "/api/places-autocomplete"),
    travelProxyUrl:
      readEnv("travelProxyUrl", "TRAVEL_PROXY_URL") ||
      (supabaseUrl ? `${supabaseUrl}/functions/v1/travel-search` : "/api/travel-search"),
    groupPlannerUrl:
      readEnv("groupPlannerUrl", "GROUP_PLANNER_URL") ||
      (supabaseUrl ? `${supabaseUrl}/functions/v1/group-planner` : "/api/group-planner"),
    generateTripUrl:
      readEnv("generateTripUrl", "GENERATE_TRIP_URL") ||
      (supabaseUrl ? `${supabaseUrl}/functions/v1/generate-trip` : "/api/generate-trip"),
    planActionsUrl:
      readEnv("planActionsUrl", "PLAN_ACTIONS_URL") ||
      (supabaseUrl ? `${supabaseUrl}/functions/v1/plan-actions` : "/api/plan-actions"),
    taskAgentUrl:
      readEnv("taskAgentUrl", "TASK_AGENT_URL") ||
      (supabaseUrl ? `${supabaseUrl}/functions/v1/task-agent` : ""),
  };
}
