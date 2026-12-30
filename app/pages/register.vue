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

const loginLink = computed(() =>
  route.query.returnTo
    ? { path: "/login", query: { returnTo: route.query.returnTo } }
    : "/login"
);

const username = ref("");
const email = ref("");
const password = ref("");
const errorMsg = ref("");
const submitting = ref(false);
const verifySentEmail = ref("");

async function handleRegister() {
  if (!email.value.trim() || !password.value) {
    errorMsg.value = "Please provide an email and password.";
    return;
  }
  if (password.value.length < 6) {
    errorMsg.value = "Password must be at least 6 characters long.";
    return;
  }

  errorMsg.value = "";
  submitting.value = true;

  try {
    const data = await authStore.signUp({
      email: email.value.trim(),
      password: password.value,
      username: username.value.trim(),
    });

    if (data?.user && (!data.session || !data.user.email_confirmed_at)) {
      verifySentEmail.value = email.value.trim();
    } else {
      await navigateTo(returnTo.value, { replace: true });
    }
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg.toLowerCase().includes("user already registered")) {
      errorMsg.value = "An account with this email already exists. Try signing in.";
    } else {
      errorMsg.value = msg || "Failed to create account. Please try again.";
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
      <h1 class="h-display mt-3 text-2xl text-[var(--fg)]">
        {{ verifySentEmail ? "Verify your email" : "Create your account" }}
      </h1>
      <p class="mt-1.5 text-sm text-[var(--muted)]">
        {{
          verifySentEmail
            ? "One quick step to activate your jet2holiday account."
            : "Save your preferences and plan group trips with zero compromise."
        }}
      </p>
    </div>

    <div class="surface-card p-6">
      <div v-if="verifySentEmail" class="flex flex-col items-center text-center gap-3 py-2">
        <div class="grid size-12 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--fg)]">
          <UIcon name="i-ph-envelope-simple-bold" class="size-6" />
        </div>
        <h2 class="h-display text-lg text-[var(--fg)]">Check your inbox</h2>
        <p class="text-sm leading-relaxed text-[var(--muted)]">
          We sent a verification link to
          <strong class="font-semibold text-[var(--fg)]">{{ verifySentEmail }}</strong>.
          Please open the link to verify your email before logging in.
        </p>
        <UButton
          block
          size="lg"
          color="primary"
          class="mt-2"
          :to="loginLink"
        >
          Proceed to Sign In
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

        <form class="flex flex-col gap-4" @submit.prevent="handleRegister">
          <UFormField
            label="Your name or handle"
            name="username"
            help="This name will appear on your group trip itineraries."
          >
            <UInput
              id="reg-username"
              v-model="username"
              type="text"
              autocomplete="nickname"
              placeholder="e.g. Alex"
              size="lg"
              class="w-full"
            />
          </UFormField>

          <UFormField label="Email" name="email" required>
            <UInput
              id="reg-email"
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
            <UInput
              id="reg-password"
              v-model="password"
              type="password"
              autocomplete="new-password"
              placeholder="At least 6 characters"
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
            {{ submitting ? "Creating account…" : "Sign up" }}
          </UButton>
        </form>
      </template>
    </div>

    <p class="mt-5 text-center text-sm text-[var(--muted)]">
      Already have an account?
      <NuxtLink
        :to="loginLink"
        class="font-semibold text-[var(--fg)] underline underline-offset-2"
      >
        Sign in
      </NuxtLink>
    </p>
  </section>
</template>
