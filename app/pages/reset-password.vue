<script setup lang="ts">
import { classifyResetLink, RESET_LINK_STATE } from "~/lib/resetLink";

definePageMeta({
  layout: "auth",
});

const GIVE_UP_MS = 8000;

const authStore = useAuthStore();
const supabase = useSupabase();

const password = ref("");
const confirm = ref("");
const submitting = ref(false);
const errorMsg = ref("");
const successMsg = ref("");
const ready = ref(false);

const link = ref(
  typeof window !== "undefined"
    ? classifyResetLink(window.location.href)
    : { state: RESET_LINK_STATE.RECOVERY, reason: "" }
);

const invalidLink = computed(() => link.value.state === RESET_LINK_STATE.INVALID);

let giveUpTimer: ReturnType<typeof setTimeout> | null = null;
let redirectTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribeAuth: (() => void) | null = null;
let cancelled = false;

onMounted(() => {
  if (link.value.state === RESET_LINK_STATE.INVALID) return;

  supabase.auth.getSession().then(({ data }) => {
    if (!cancelled && data?.session) {
      ready.value = true;
      if (giveUpTimer) {
        clearTimeout(giveUpTimer);
        giveUpTimer = null;
      }
    }
  });

  const { data: listener } = supabase.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") {
      ready.value = true;
      if (giveUpTimer) {
        clearTimeout(giveUpTimer);
        giveUpTimer = null;
      }
    }
  });
  unsubscribeAuth = () => listener?.subscription?.unsubscribe?.();

  giveUpTimer = setTimeout(() => {
    if (!ready.value) {
      link.value = {
        state: RESET_LINK_STATE.INVALID,
        reason:
          "We couldn't verify this reset link. It may have expired or already been used.",
      };
    }
  }, GIVE_UP_MS);
});

onBeforeUnmount(() => {
  cancelled = true;
  if (giveUpTimer) clearTimeout(giveUpTimer);
  if (redirectTimer) clearTimeout(redirectTimer);
  unsubscribeAuth?.();
});

async function handleSubmit() {
  if (password.value.length < 6) {
    errorMsg.value = "Password must be at least 6 characters.";
    return;
  }
  if (password.value !== confirm.value) {
    errorMsg.value = "Passwords do not match. Please re-enter them.";
    return;
  }

  errorMsg.value = "";
  submitting.value = true;

  try {
    await authStore.updatePassword(password.value);
    successMsg.value = "Your password has been updated successfully!";
    redirectTimer = setTimeout(() => {
      navigateTo("/hub", { replace: true });
    }, 1800);
  } catch (err: any) {
    errorMsg.value = err?.message || "Failed to update password. Please try again.";
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <section class="mx-auto flex min-h-[calc(100dvh-3.5rem)] w-full max-w-md flex-col justify-center px-4 py-10">
    <div class="mb-6 text-center">
      <div class="text-2xl font-medium tracking-[-0.03em] text-[var(--fg)]">
        jet2<strong class="font-extrabold">holiday</strong>
      </div>
      <h1 class="h-display mt-3 text-2xl text-[var(--fg)]">
        {{ invalidLink ? "Link no longer valid" : "Set a new password" }}
      </h1>
      <p v-if="!invalidLink" class="mt-1.5 text-sm text-[var(--muted)]">
        Choose a strong password for your jet2holiday account.
      </p>
    </div>

    <div class="surface-card p-6">
      <div v-if="invalidLink" class="flex flex-col items-center text-center gap-4 py-2">
        <div class="grid size-12 place-items-center rounded-full bg-[var(--nom-soft)] text-[var(--nom)]">
          <UIcon name="i-ph-link-break-bold" class="size-6" />
        </div>
        <p class="text-sm leading-relaxed text-[var(--muted)]">
          {{ link.reason || "This reset link could not be used." }}
        </p>
        <UButton block size="lg" color="primary" to="/forgot-password">
          Send me a new link
        </UButton>
      </div>

      <div v-else-if="successMsg" class="flex flex-col items-center text-center gap-3 py-2">
        <div class="grid size-12 place-items-center rounded-full bg-[var(--gerund-soft)] text-[var(--gerund)]">
          <UIcon name="i-ph-check-circle-bold" class="size-6" />
        </div>
        <h2 class="h-display text-lg text-[var(--fg)]">Password updated</h2>
        <p class="text-sm text-[var(--muted)]">
          {{ successMsg }} Redirecting you now…
        </p>
      </div>

      <template v-else>
        <UAlert
          v-if="errorMsg"
          color="error"
          variant="subtle"
          icon="i-ph-warning-circle-bold"
          :description="errorMsg"
          class="mb-4"
        />

        <div
          v-if="!ready"
          class="mb-4 flex items-center gap-2.5 rounded-[12px] border border-[var(--border)] bg-[var(--bg-alt)] px-3.5 py-2.5 text-xs font-medium text-[var(--muted)]"
        >
          <UIcon name="i-ph-circle-notch-bold" class="size-4 animate-spin" />
          <span>Verifying your reset link…</span>
        </div>

        <form class="flex flex-col gap-4" @submit.prevent="handleSubmit">
          <UFormField label="New password" name="password" required>
            <UInput
              id="reset-password"
              v-model="password"
              type="password"
              autocomplete="new-password"
              placeholder="At least 6 characters"
              size="lg"
              class="w-full"
              :disabled="!ready || submitting"
              required
            />
          </UFormField>

          <UFormField label="Confirm new password" name="confirm" required>
            <UInput
              id="reset-confirm"
              v-model="confirm"
              type="password"
              autocomplete="new-password"
              placeholder="Re-enter your new password"
              size="lg"
              class="w-full"
              :disabled="!ready || submitting"
              required
            />
          </UFormField>

          <UButton
            type="submit"
            block
            size="lg"
            color="primary"
            :disabled="!ready || submitting"
            :loading="submitting"
            class="mt-1"
          >
            {{ submitting ? "Updating…" : "Update password" }}
          </UButton>
        </form>
      </template>
    </div>
  </section>
</template>
