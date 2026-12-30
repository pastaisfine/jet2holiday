export default defineNuxtConfig({
  ssr: false,
  compatibilityDate: "2025-05-01",
  future: {
    compatibilityVersion: 4,
  },
  devtools: { enabled: false },

  modules: ["@nuxt/ui", "@pinia/nuxt", "@nuxt/fonts"],

  css: ["~/assets/css/main.css"],

  fonts: {
    families: [
      { name: "Inter", provider: "google", weights: [400, 500, 600, 700, 800] },
      { name: "JetBrains Mono", provider: "google", weights: [400, 500, 600, 700] },
    ],
  },

  colorMode: {
    preference: "system",
    fallback: "light",
    classSuffix: "",
    dataValue: "theme",
    storageKey: "theme",
  },

  runtimeConfig: {
    public: {
      supabaseUrl: process.env.NUXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || "",
      supabaseAnonKey: process.env.NUXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "",
      mapboxToken: process.env.NUXT_PUBLIC_MAPBOX_TOKEN || process.env.VITE_MAPBOX_TOKEN || "",
      siteUrl: process.env.NUXT_PUBLIC_SITE_URL || process.env.VITE_SITE_URL || "",
      placesProxyUrl: process.env.NUXT_PUBLIC_PLACES_PROXY_URL || process.env.VITE_PLACES_PROXY_URL || "",
      travelProxyUrl: process.env.NUXT_PUBLIC_TRAVEL_PROXY_URL || process.env.VITE_TRAVEL_PROXY_URL || "",
      groupPlannerUrl: process.env.NUXT_PUBLIC_GROUP_PLANNER_URL || process.env.VITE_GROUP_PLANNER_URL || "",
      generateTripUrl: process.env.NUXT_PUBLIC_GENERATE_TRIP_URL || process.env.VITE_GENERATE_TRIP_URL || "",
      planActionsUrl: process.env.NUXT_PUBLIC_PLAN_ACTIONS_URL || process.env.VITE_PLAN_ACTIONS_URL || "",
      taskAgentUrl: process.env.NUXT_PUBLIC_TASK_AGENT_URL || process.env.VITE_TASK_AGENT_URL || "",
    },
  },

  app: {
    head: {
      title: "jet2holiday — Group Trip Planner",
      meta: [
        { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
        { name: "theme-color", content: "#ffffff" },
      ],
    },
  },

  vite: {
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("node_modules/mapbox-gl")) return "mapbox";
            if (id.includes("node_modules/jspdf")) return "jspdf";
          },
        },
      },
    },
  },
});
