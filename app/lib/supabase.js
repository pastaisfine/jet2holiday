import { createClient } from "@supabase/supabase-js";
import { getPublicEnv } from "./runtimeEnv";

let clientInstance = null;

export function getSupabaseClient() {
  if (clientInstance) return clientInstance;

  const { supabaseUrl, supabaseAnonKey } = getPublicEnv();
  if (!supabaseUrl || !supabaseAnonKey) {
    console.warn(
      "Supabase credentials missing. Make sure NUXT_PUBLIC_SUPABASE_URL/VITE_SUPABASE_URL and NUXT_PUBLIC_SUPABASE_ANON_KEY/VITE_SUPABASE_ANON_KEY are set in your .env file."
    );
  }

  clientInstance = createClient(
    supabaseUrl || "https://placeholder.supabase.co",
    supabaseAnonKey || "placeholder-anon-key"
  );
  return clientInstance;
}

/**
 * Lazy Proxy so importing `supabase` before Nuxt's runtime-env plugin runs
 * still initializes with the real runtimeConfig values on first access.
 */
export const supabase = new Proxy(
  {},
  {
    get(_target, prop) {
      const client = getSupabaseClient();
      const value = client[prop];
      return typeof value === "function" ? value.bind(client) : value;
    },
  }
);
