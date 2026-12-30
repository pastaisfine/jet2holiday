<script setup lang="ts">
import { getUserTrips } from "~/services/tripService";

const authStore = useAuthStore();
const tripStore = useTripStore();
const deckStore = useDeckStore();
const planStore = usePlanStore();
const supabase = useSupabase();

const usernameInput = ref("");
const avatarUrlInput = ref("");
const profileMsg = ref<{ text: string; isError: boolean }>({ text: "", isError: false });
const savingProfile = ref(false);

const userTrips = shallowRef<any[]>([]);
const loadingTrips = ref(false);
const tripsError = ref("");

const showPasswordChange = ref(false);
const newPassword = ref("");
const confirmPassword = ref("");
const pwdMsg = ref<{ text: string; isError: boolean }>({ text: "", isError: false });
const savingPwd = ref(false);

const startOverOpen = ref(false);
const startOverBusy = ref(false);
const leaveOpen = ref(false);

const userInitial = computed(() =>
  (authStore.profile?.username || authStore.user?.email || "A").slice(0, 1).toUpperCase()
);

watch(
  () => authStore.profile,
  (prof) => {
    if (!prof) return;
    usernameInput.value = prof.username || "";
    avatarUrlInput.value = prof.avatarUrl || "";
  },
  { immediate: true }
);

watch(
  () => authStore.user?.id,
  async (userId, _prev, onCleanup) => {
    if (!userId) {
      userTrips.value = [];
      return;
    }

    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });

    loadingTrips.value = true;
    tripsError.value = "";
    try {
      const trips = await getUserTrips(userId);
      if (!cancelled) userTrips.value = trips;
    } catch (err: any) {
      if (!cancelled) tripsError.value = err?.message || "Failed to load trips.";
    } finally {
      if (!cancelled) loadingTrips.value = false;
    }
  },
  { immediate: true }
);

async function handleUpdateProfile() {
  profileMsg.value = { text: "", isError: false };
  savingProfile.value = true;

  try {
    await authStore.updateProfile({
      username: usernameInput.value.trim(),
      avatarUrl: avatarUrlInput.value.trim(),
    });
    profileMsg.value = { text: "Profile updated successfully!", isError: false };
  } catch (err: any) {
    profileMsg.value = {
      text: err?.message || "Failed to update profile.",
      isError: true,
    };
  } finally {
    savingProfile.value = false;
  }
}

async function handleUpdatePassword() {
  if (!newPassword.value || newPassword.value.length < 6) {
    pwdMsg.value = { text: "Password must be at least 6 characters long.", isError: true };
    return;
  }
  if (newPassword.value !== confirmPassword.value) {
    pwdMsg.value = { text: "Passwords do not match.", isError: true };
    return;
  }

  pwdMsg.value = { text: "", isError: false };
  savingPwd.value = true;

  try {
    await authStore.updatePassword(newPassword.value);
    pwdMsg.value = { text: "Password updated successfully!", isError: false };
    newPassword.value = "";
    confirmPassword.value = "";
    setTimeout(() => {
      showPasswordChange.value = false;
    }, 1800);
  } catch (err: any) {
    pwdMsg.value = {
      text: err?.message || "Failed to update password.",
      isError: true,
    };
  } finally {
    savingPwd.value = false;
  }
}

function handleSwitchTrip(trip: any) {
  tripStore.loadTrip(trip);
  deckStore.resetDeck();
  planStore.resetPlan();
  navigateTo("/hub");
}

function handleCreateNewTrip() {
  tripStore.startNewTrip();
  deckStore.resetDeck();
  planStore.resetPlan();
  navigateTo("/setup/step1");
}

function handleResetTripOnly() {
  deckStore.resetDeck();
  planStore.resetPlan();
  tripStore.resetTrip();
  startOverOpen.value = false;
  navigateTo("/setup/step1");
}

async function handleResetEverything() {
  startOverBusy.value = true;
  try {
    if (authStore.user?.id) {
      const { error } = await supabase.rpc("reset_user_swipes");
      if (error) console.warn("Failed to delete swipe history:", error.message);
    }
  } finally {
    deckStore.resetDeck();
    planStore.resetPlan();
    tripStore.resetTrip();
    startOverBusy.value = false;
    startOverOpen.value = false;
    navigateTo("/setup/step1");
  }
}

function handleLeaveTrip() {
  deckStore.resetDeck();
  planStore.resetPlan();
  tripStore.resetTrip();
  leaveOpen.value = false;
}

async function handleSignOut() {
  try {
    await authStore.signOut();
    await navigateTo("/login", { replace: true });
  } catch (err) {
    console.error("Sign out error:", err);
  }
}
</script>

<template>
  <section class="mx-auto w-full max-w-2xl px-4 py-6 sm:px-6 flex flex-col gap-5">
    <div>
      <p class="eyebrow">Your jet2holiday account &amp; preferences</p>
      <h1 class="h-display mt-1 text-2xl sm:text-3xl text-[var(--fg)]">Profile</h1>
    </div>

    <!-- Signed-out guest view -->
    <div v-if="!authStore.user" class="surface-card p-6 sm:p-8 text-center flex flex-col items-center gap-4">
      <div
        class="grid size-14 place-items-center rounded-full bg-[var(--accent-soft)] text-xl font-bold text-[var(--fg)]"
      >
        ?
      </div>
      <div>
        <h2 class="h-display text-xl text-[var(--fg)]">You're exploring as a guest</h2>
        <p class="mt-1.5 max-w-sm text-sm leading-relaxed text-[var(--muted)]">
          Sign in or create an account to save your travel style, manage your profile, and sync
          group itineraries.
        </p>
      </div>
      <div class="flex w-full max-w-xs gap-2.5 pt-1">
        <UButton block size="lg" color="primary" to="/login" class="flex-1">
          Sign In
        </UButton>
        <UButton block size="lg" color="neutral" variant="outline" to="/register" class="flex-1">
          Register
        </UButton>
      </div>
    </div>

    <!-- Signed-in view -->
    <template v-else>
      <!-- User Identity Card -->
      <div class="surface-card p-5 sm:p-6 flex items-center gap-4">
        <div
          class="grid size-14 shrink-0 place-items-center overflow-hidden rounded-full border border-[var(--border)] bg-[var(--fg)] text-lg font-bold text-[var(--surface)]"
        >
          <img
            v-if="authStore.profile?.avatarUrl"
            :src="authStore.profile.avatarUrl"
            :alt="authStore.profile.username"
            class="size-full object-cover"
          >
          <span v-else>{{ userInitial }}</span>
        </div>

        <div class="min-w-0 flex-1">
          <h2 class="truncate text-lg font-bold text-[var(--fg)]">
            {{ authStore.profile?.username || "Traveler" }}
          </h2>
          <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
            <span class="truncate">{{ authStore.user.email }}</span>
            <UBadge
              :color="authStore.profile?.isEmailVerified ? 'success' : 'warning'"
              variant="subtle"
              size="xs"
            >
              {{ authStore.profile?.isEmailVerified ? "Verified" : "Pending" }}
            </UBadge>
          </div>
        </div>
      </div>

      <!-- Account Details -->
      <div class="surface-card p-5 sm:p-6 flex flex-col gap-4">
        <div>
          <h2 class="h-display text-lg text-[var(--fg)]">Account Details</h2>
          <p class="mt-0.5 text-xs text-[var(--muted)]">
            Manage how other group members see you in jet2holiday.
          </p>
        </div>

        <UAlert
          v-if="profileMsg.text"
          :color="profileMsg.isError ? 'error' : 'success'"
          variant="subtle"
          :description="profileMsg.text"
        />

        <form class="flex flex-col gap-4" @submit.prevent="handleUpdateProfile">
          <UFormField label="Display Name / Username" name="username">
            <UInput
              id="prof-username"
              v-model="usernameInput"
              type="text"
              placeholder="e.g. Alex"
              size="lg"
              class="w-full"
            />
          </UFormField>

          <UFormField
            label="Profile Image URL (optional)"
            name="avatarUrl"
            help="Direct image URL for your profile photo."
          >
            <UInput
              id="prof-avatar"
              v-model="avatarUrlInput"
              type="url"
              placeholder="https://example.com/avatar.jpg"
              size="lg"
              class="w-full"
            />
          </UFormField>

          <UButton
            type="submit"
            block
            color="neutral"
            variant="outline"
            size="lg"
            :loading="savingProfile"
          >
            {{ savingProfile ? "Saving changes…" : "Save Profile Details" }}
          </UButton>
        </form>
      </div>

      <!-- Password & Security -->
      <div class="surface-card p-5 sm:p-6 flex flex-col gap-4">
        <div>
          <h2 class="h-display text-lg text-[var(--fg)]">Password &amp; Security</h2>
          <p class="mt-0.5 text-xs text-[var(--muted)]">
            Your password is secure and encrypted.
          </p>
        </div>

        <div class="flex items-center justify-between gap-3 rounded-[12px] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5">
          <div class="flex items-center gap-2 text-sm">
            <span class="text-[var(--muted)]">Password:</span>
            <span class="font-mono tracking-widest text-[var(--fg)]">••••••••••••</span>
          </div>
          <UButton
            size="xs"
            color="neutral"
            variant="outline"
            @click="showPasswordChange = !showPasswordChange"
          >
            {{ showPasswordChange ? "Cancel" : "Change Password" }}
          </UButton>
        </div>

        <form v-if="showPasswordChange" class="flex flex-col gap-4 pt-1" @submit.prevent="handleUpdatePassword">
          <UAlert
            v-if="pwdMsg.text"
            :color="pwdMsg.isError ? 'error' : 'success'"
            variant="subtle"
            :description="pwdMsg.text"
          />

          <UFormField label="New Password" name="newPassword" required>
            <UInput
              id="new-pwd"
              v-model="newPassword"
              type="password"
              autocomplete="new-password"
              placeholder="At least 6 characters"
              size="lg"
              class="w-full"
              required
            />
          </UFormField>

          <UFormField label="Confirm New Password" name="confirmPassword" required>
            <UInput
              id="confirm-pwd"
              v-model="confirmPassword"
              type="password"
              autocomplete="new-password"
              placeholder="Re-type new password"
              size="lg"
              class="w-full"
              required
            />
          </UFormField>

          <UButton type="submit" block size="lg" color="primary" :loading="savingPwd">
            {{ savingPwd ? "Updating password…" : "Update Password" }}
          </UButton>
        </form>
      </div>

      <!-- Activity -->
      <div class="surface-card p-5 sm:p-6 flex flex-col gap-3">
        <div>
          <h2 class="h-display text-lg text-[var(--fg)]">jet2holiday Activity</h2>
          <p class="mt-0.5 text-xs text-[var(--muted)]">
            Your current trip voting and persona signals.
          </p>
        </div>

        <div class="flex flex-wrap gap-2">
          <span
            v-if="tripStore.styleName"
            class="rounded-full bg-[var(--fg)] px-3 py-1 text-xs font-semibold text-[var(--surface)]"
          >
            Style: {{ tripStore.styleName }}
          </span>
          <span
            class="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1 text-xs font-medium tabular-nums text-[var(--fg)]"
          >
            {{ deckStore.likes }} Likes
          </span>
          <span
            class="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1 text-xs font-medium tabular-nums text-[var(--fg)]"
          >
            {{ deckStore.skips }} Skips
          </span>
        </div>
      </div>

      <!-- My Trips -->
      <div class="surface-card p-5 sm:p-6 flex flex-col gap-4">
        <div>
          <h2 class="h-display text-lg text-[var(--fg)]">Trips</h2>
          <p class="mt-0.5 text-xs text-[var(--muted)]">
            {{
              tripStore.pipelineDest
                ? `Current trip: ${tripStore.pipelineDest}`
                : "Switch between your trips or start fresh with a new destination."
            }}
          </p>
        </div>

        <div class="flex flex-col gap-2">
          <p class="eyebrow">My Trips</p>

          <p v-if="loadingTrips" class="text-sm text-[var(--muted)]">Loading trips…</p>
          <UAlert v-else-if="tripsError" color="error" variant="subtle" :description="tripsError" />
          <p v-else-if="userTrips.length === 0" class="text-sm text-[var(--muted)]">
            No trips yet. Create your first trip!
          </p>

          <div
            v-for="trip in userTrips"
            v-else
            :key="trip.id"
            class="flex items-center justify-between gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3"
          >
            <div class="min-w-0">
              <div class="truncate text-sm font-semibold text-[var(--fg)]">
                {{ trip.destination || "Untitled Trip" }}
              </div>
              <div class="text-xs text-[var(--muted)]">
                {{ trip.id === tripStore.tripId ? "Current trip" : "Saved trip" }}
              </div>
            </div>

            <div v-if="trip.id === tripStore.tripId" class="flex shrink-0 items-center gap-2">
              <UBadge color="primary" variant="subtle" size="sm">Current</UBadge>
              <UButton
                size="xs"
                color="error"
                variant="outline"
                @click="leaveOpen = true"
              >
                Leave
              </UButton>
            </div>
            <UButton
              v-else
              size="xs"
              color="neutral"
              variant="outline"
              @click="handleSwitchTrip(trip)"
            >
              Switch
            </UButton>
          </div>
        </div>

        <div class="flex flex-col gap-2 pt-1">
          <UButton block size="lg" color="primary" @click="handleCreateNewTrip">
            Create New Trip
          </UButton>
          <UButton block size="lg" color="neutral" variant="outline" @click="startOverOpen = true">
            Start over
          </UButton>
        </div>
      </div>

      <!-- Log out -->
      <div class="pb-4">
        <UButton
          block
          size="lg"
          color="error"
          variant="outline"
          icon="i-ph-sign-out-bold"
          @click="handleSignOut"
        >
          Log out
        </UButton>
      </div>
    </template>

    <!-- Start Over Confirm Modal -->
    <UModal
      v-model:open="startOverOpen"
      :dismissible="!startOverBusy"
      :ui="{ content: 'max-w-sm rounded-[24px] bg-[var(--surface)] ring-1 ring-[var(--border)] p-6' }"
    >
      <template #content>
        <div class="flex flex-col gap-4">
          <div>
            <h3 class="h-display text-lg text-[var(--fg)]">Start over?</h3>
            <p class="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
              Also delete your trip history from our servers? Your swipe history is used to shape
              future recommendations.
            </p>
          </div>

          <div class="flex flex-col gap-2">
            <UButton
              block
              size="lg"
              color="neutral"
              variant="outline"
              :disabled="startOverBusy"
              @click="handleResetTripOnly"
            >
              Reset trip only
            </UButton>
            <UButton
              block
              size="lg"
              color="error"
              :loading="startOverBusy"
              @click="handleResetEverything"
            >
              {{ startOverBusy ? "Deleting…" : "Reset everything" }}
            </UButton>
            <UButton
              block
              size="md"
              color="neutral"
              variant="ghost"
              :disabled="startOverBusy"
              @click="startOverOpen = false"
            >
              Cancel
            </UButton>
          </div>
        </div>
      </template>
    </UModal>

    <!-- Leave Trip Confirm Modal -->
    <UModal
      v-model:open="leaveOpen"
      :ui="{ content: 'max-w-sm rounded-[24px] bg-[var(--surface)] ring-1 ring-[var(--border)] p-6' }"
    >
      <template #content>
        <div class="flex flex-col gap-4">
          <div>
            <h3 class="h-display text-lg text-[var(--fg)]">Leave this trip?</h3>
            <p class="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
              You'll return to the trip menu, where you can switch to another trip or create a new
              one. Nothing is deleted — you stay a member, and your progress is saved for when you
              come back.
            </p>
          </div>

          <div class="flex flex-col gap-2">
            <UButton block size="lg" color="error" @click="handleLeaveTrip">
              Leave trip
            </UButton>
            <UButton block size="md" color="neutral" variant="ghost" @click="leaveOpen = false">
              Cancel
            </UButton>
          </div>
        </div>
      </template>
    </UModal>
  </section>
</template>
