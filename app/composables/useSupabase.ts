import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "~/lib/supabase";

/**
 * Returns the shared browser Supabase client configured from Nuxt runtimeConfig
 * (supporting both NUXT_PUBLIC_* and legacy VITE_* env vars).
 */
export function useSupabase(): SupabaseClient {
  return getSupabaseClient();
}
