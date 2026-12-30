<script setup lang="ts">
definePageMeta({
  layout: "auth",
});

const route = useRoute();
const authStore = useAuthStore();

const returnTo = computed(() => {
  const raw = route.query.returnTo;
  if (typeof raw === "string" && raw.startsWith("/")) return raw;
  return "/setup/step1";
});

const registerLink = computed(() =>
  route.query.returnTo
    ? { path: "/register", query: { returnTo: route.query.returnTo } }
    : "/register"
);

const email = ref("");
const password = ref("");
const errorMsg = ref("");
const submitting = ref(false);

async function handleLogin() {
  if (!email.value.trim() || !password.value) {
    errorMsg.value = "Please enter both your email and password.";
    return;
  }

  errorMsg.value = "";
  submitting.value = true;

  try {
    const data = await authStore.signIn({
      email: email.value.trim(),
      password: password.value,
    });
    if (data?.user && !data.user.email_confirmed_at && data.session === null) {
      errorMsg.value =
        "Your email address is not verified yet. Please check your inbox and confirm your email before signing in.";
      return;
    }
    await navigateTo(returnTo.value, { replace: true });
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg.toLowerCase().includes("invalid login credentials")) {
      errorMsg.value = "Incorrect email or password. Please try again.";
    } else if (msg.toLowerCase().includes("email not confirmed")) {
      errorMsg.value =
        "Your email has not been verified yet. Please check your email for the confirmation link.";
    } else {
      errorMsg.value = msg || "Failed to sign in. Please check your connection and try again.";
    }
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
      <h1 class="h-display mt-3 text-2xl text-[var(--fg)]">Welcome back</h1>
      <p class="mt-1.5 text-sm text-[var(--muted)]">
        Sign in to access your trips and collaborate with your group.
      </p>
    </div>

    <div class="surface-card p-6">
      <UAlert
        v-if="errorMsg"
        color="error"
        variant="subtle"
        icon="i-ph-warning-circle-bold"
        :description="errorMsg"
        class="mb-4"
      />

      <form class="flex flex-col gap-4" @submit.prevent="handleLogin">
        <UFormField label="Email" name="email" required>
          <UInput
            id="login-email"
            v-model="email"
            type="email"
            autocomplete="email"
            placeholder="you@example.com"
            size="lg"
            class="w-full"
            required
          />
        </UFormField>

        <UFormField label="Password" name="password" required>
          <template #hint>
            <NuxtLink
              to="/forgot-password"
              class="text-xs font-medium text-[var(--muted)] hover:text-[var(--fg)] transition-colors"
            >
              Forgot password?
            </NuxtLink>
          </template>
          <UInput
            id="login-password"
            v-model="password"
            type="password"
            autocomplete="current-password"
            placeholder="••••••••"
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
          {{ submitting ? "Signing in…" : "Sign in" }}
        </UButton>
      </form>
    </div>

    <p class="mt-5 text-center text-sm text-[var(--muted)]">
      Don't have an account?
      <NuxtLink
        :to="registerLink"
        class="font-semibold text-[var(--fg)] underline underline-offset-2"
      >
        Create an account
      </NuxtLink>
    </p>
  </section>
</template>
