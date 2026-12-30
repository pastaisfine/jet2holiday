import { defineStore } from "pinia";
import type { Session, User } from "@supabase/supabase-js";
import { buildResetRedirect } from "~/lib/resetLink";
import { getPublicEnv } from "~/lib/runtimeEnv";

export interface UserProfile {
  id: string;
  email: string | undefined;
  username: string;
  avatarUrl: string;
  avatarColor: string;
  isEmailVerified: boolean;
  rhythm: string;
  density: string;
  dining: string;
  foodBudget: string;
  dietary: string[];
  preferenceNote: string;
  preferencesCompleted: boolean;
  travelStyle: string;
}

interface DbProfileRow {
  id: string;
  username?: string;
  avatar_url?: string;
  avatar_color?: string;
  rhythm?: string;
  density?: string;
  dining?: string;
  food_budget?: string;
  dietary?: string[];
  preference_note?: string;
  preferences_completed?: boolean;
  travel_style?: string;
}

export const useAuthStore = defineStore("auth", () => {
  const session = shallowRef<Session | null>(null);
  const user = shallowRef<User | null>(null);
  const dbProfile = shallowRef<DbProfileRow | null>(null);
  const loading = ref(true);

  let initialized = false;
  let initPromise: Promise<void> | null = null;
  let unsubscribeAuth: (() => void) | null = null;

  const profile = computed<UserProfile | null>(() => {
    const u = user.value;
    if (!u) return null;
    const meta = (u.user_metadata || {}) as Record<string, string | undefined>;
    const row = dbProfile.value;
    const username =
      row?.username ||
      meta.username ||
      meta.full_name ||
      (u.email ? u.email.split("@")[0] : "Traveler") ||
      "Traveler";

    return {
      id: u.id,
      email: u.email,
      username,
      avatarUrl: row?.avatar_url || meta.avatar_url || "",
      avatarColor: row?.avatar_color || "#F19A6A",
      isEmailVerified: Boolean(u.email_confirmed_at),
      rhythm: row?.rhythm || "",
      density: row?.density || "",
      dining: row?.dining || "",
      foodBudget: row?.food_budget || "",
      dietary: row?.dietary || [],
      preferenceNote: row?.preference_note || "",
      preferencesCompleted: Boolean(row?.preferences_completed),
      travelStyle: row?.travel_style || "",
    };
  });

  async function loadOrCreateProfile(u: User | null) {
    if (!u) {
      dbProfile.value = null;
      return;
    }
    const supabase = useSupabase();
    try {
      const { data } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", u.id)
        .maybeSingle();

      if (data) {
        dbProfile.value = data as DbProfileRow;
        return;
      }

      const meta = (u.user_metadata || {}) as Record<string, string | undefined>;
      const fallbackUsername =
        meta.username || meta.full_name || u.email?.split("@")[0] || "Traveler";
      const { data: created } = await supabase
        .from("profiles")
        .upsert({
          id: u.id,
          username: fallbackUsername,
          avatar_url: meta.avatar_url || "",
          avatar_color: "#F19A6A",
        })
        .select()
        .single();

      if (created) {
        dbProfile.value = created as DbProfileRow;
      }
    } catch (err) {
      console.warn("Error loading or creating profile:", err);
    }
  }

  function init(): Promise<void> {
    if (initialized && initPromise) return initPromise;
    initialized = true;

    const supabase = useSupabase();

    initPromise = (async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) {
          console.error("Auth getSession failed:", error.code, error.message);
        }
        session.value = data?.session ?? null;
        user.value = data?.session?.user ?? null;
        if (user.value) {
          await loadOrCreateProfile(user.value);
        }
      } catch (err) {
        console.warn("Error initializing auth session:", err);
      } finally {
        loading.value = false;
      }

      if (!unsubscribeAuth) {
        const { data: authListener } = supabase.auth.onAuthStateChange(
          (_event, newSession) => {
            session.value = newSession;
            user.value = newSession?.user ?? null;
            loading.value = false;
            loadOrCreateProfile(newSession?.user ?? null);
          }
        );
        unsubscribeAuth = () => authListener?.subscription?.unsubscribe?.();
      }
    })();

    return initPromise;
  }

  async function fetchProfile() {
    const u = user.value;
    if (!u) return null;
    const supabase = useSupabase();
    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", u.id)
      .single();
    if (!error && data) {
      dbProfile.value = data as DbProfileRow;
    }
    return data as DbProfileRow | null;
  }

  async function signUp({
    email,
    password,
    username,
    avatarUrl,
  }: {
    email: string;
    password: string;
    username?: string;
    avatarUrl?: string;
  }) {
    const supabase = useSupabase();
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          username: username?.trim() || email.split("@")[0],
          avatar_url: avatarUrl || "",
        },
      },
    });
    if (error) throw error;
    return data;
  }

  async function signIn({ email, password }: { email: string; password: string }) {
    const supabase = useSupabase();
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (error) throw error;
    return data;
  }

  async function signOut() {
    const supabase = useSupabase();
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    session.value = null;
    user.value = null;
    dbProfile.value = null;
  }

  async function updateProfile({
    username,
    avatarUrl,
  }: {
    username?: string;
    avatarUrl?: string;
  }) {
    const supabase = useSupabase();
    const authUpdates: Record<string, string> = {};
    if (username !== undefined) authUpdates.username = username.trim();
    if (avatarUrl !== undefined) authUpdates.avatar_url = avatarUrl.trim();

    const { data, error } = await supabase.auth.updateUser({ data: authUpdates });
    if (error) throw error;
    if (data?.user) {
      user.value = data.user;
    }

    if (user.value) {
      const dbUpdates: Record<string, string> = {};
      if (username !== undefined) dbUpdates.username = username.trim();
      if (avatarUrl !== undefined) dbUpdates.avatar_url = avatarUrl.trim();

      const { error: dbError } = await supabase
        .from("profiles")
        .update(dbUpdates)
        .eq("id", user.value.id);
      if (dbError) console.warn("Profile DB update failed:", dbError);
      else await fetchProfile();
    }

    return data;
  }

  async function savePreferences(preferences: {
    rhythm?: string;
    density?: string;
    dining?: string;
    foodBudget?: string;
    dietary?: string[];
    note?: string;
    completed?: boolean;
  }) {
    if (!user.value) return;
    const supabase = useSupabase();

    const updates = {
      rhythm: preferences.rhythm || "",
      density: preferences.density || "",
      dining: preferences.dining || "",
      food_budget: preferences.foodBudget || "",
      dietary: preferences.dietary || [],
      preference_note: preferences.note || "",
      preferences_completed: preferences.completed ?? false,
    };

    const { error } = await supabase
      .from("profiles")
      .update(updates)
      .eq("id", user.value.id);

    if (error) throw error;
    await fetchProfile();
  }

  async function sendPasswordReset(email: string) {
    const supabase = useSupabase();
    const redirectTo = buildResetRedirect(
      getPublicEnv().siteUrl,
      typeof window !== "undefined" ? window.location.origin : ""
    );
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) throw error;
  }

  async function updatePassword(newPassword: string) {
    const supabase = useSupabase();
    const { data, error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw error;
    return data;
  }

  return {
    session,
    user,
    profile,
    loading,
    init,
    fetchProfile,
    signUp,
    signIn,
    signOut,
    updateProfile,
    savePreferences,
    sendPasswordReset,
    updatePassword,
  };
});
