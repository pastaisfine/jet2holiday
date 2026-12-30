<script setup lang="ts">
definePageMeta({
  layout: "auth",
});

const authStore = useAuthStore();

const email = ref("");
const submitting = ref(false);
const errorMsg = ref("");
const sent = ref(false);

async function handleSubmit() {
  const trimmed = email.value.trim();
  if (!trimmed) {
    errorMsg.value = "Please enter your email address.";
    return;
  }

  errorMsg.value = "";
  submitting.value = true;

  try {
    await authStore.sendPasswordReset(trimmed);
    sent.value = true;
  } catch (err: any) {
    errorMsg.value = err?.message || "Something went wrong. Please try again.";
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
      <h1 class="h-display mt-3 text-2xl text-[var(--fg)]">Reset your password</h1>
      <p class="mt-1.5 text-sm text-[var(--muted)]">
        {{
          sent
            ? "Check your inbox for the reset link."
            : "Enter the email you registered with and we'll send you a password reset link."
        }}
      </p>
    </div>

    <div class="surface-card p-6">
      <div v-if="sent" class="flex flex-col items-center text-center gap-3 py-2">
        <div class="grid size-12 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--fg)]">
          <UIcon name="i-ph-envelope-simple-bold" class="size-6" />
        </div>
        <h2 class="h-display text-lg text-[var(--fg)]">Email sent</h2>
        <p class="text-sm leading-relaxed text-[var(--muted)]">
          We sent a password reset link to
          <strong class="font-semibold text-[var(--fg)]">{{ email.trim() }}</strong>.
          Check your inbox (and spam folder) and click the link to set a new password.
        </p>
        <UButton block size="lg" color="primary" to="/login" class="mt-2">
          Back to Sign In
        </UButton>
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

        <form class="flex flex-col gap-4" @submit.prevent="handleSubmit">
          <UFormField label="Email address" name="email" required>
            <UInput
              id="forgot-email"
              v-model="email"
              type="email"
              autocomplete="email"
              placeholder="you@example.com"
              size="lg"
              class="w-full"
              required
            />
          </UFormField>

          <UButton
            type="submit"
            block
            size="lg"
            color="primary"
            :loading="submitting"
            class="mt-1"
          >
            {{ submitting ? "Sending…" : "Send reset link" }}
          </UButton>
        </form>
      </template>
    </div>

    <p class="mt-5 text-center text-sm text-[var(--muted)]">
      Remembered it?
      <NuxtLink
        to="/login"
        class="font-semibold text-[var(--fg)] underline underline-offset-2"
      >
        Back to Sign In
      </NuxtLink>
    </p>
  </section>
</template>
