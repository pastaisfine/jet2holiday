import { supabase } from "../lib/supabase";
import { getPublicEnv } from "../lib/runtimeEnv";

let abortCtrl = null;

async function buildAuthHeaders() {
  const { supabaseAnonKey } = getPublicEnv();
  const headers = { "Content-Type": "application/json" };
  if (supabaseAnonKey) headers.apikey = supabaseAnonKey;

  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    } else if (supabaseAnonKey) {
      headers.Authorization = `Bearer ${supabaseAnonKey}`;
    }
  } catch {
    if (supabaseAnonKey) {
      headers.Authorization = `Bearer ${supabaseAnonKey}`;
    }
  }
  return headers;
}

export async function searchPlaces(query) {
  if (abortCtrl) abortCtrl.abort();
  abortCtrl = new AbortController();

  const { placesProxyUrl } = getPublicEnv();
  const headers = await buildAuthHeaders();

  const res = await fetch(placesProxyUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ q: query }),
    signal: abortCtrl.signal,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Search failed");
  }

  const data = await res.json();
  return data.predictions || [];
}
