const PROTECTED_PATHS = new Set([
  "/setup",
  "/setup/step1",
  "/setup/step2",
  "/setup/step3",
  "/swipe/history",
  "/tasks",
]);

export default defineNuxtRouteMiddleware(async (to) => {
  if (to.path === "/setup") {
    return navigateTo("/setup/step1", { replace: true });
  }

  const requiresAuth = Boolean(to.meta.requiresAuth) || PROTECTED_PATHS.has(to.path);
  if (!requiresAuth) return;

  const authStore = useAuthStore();
  if (authStore.loading) {
    await authStore.init();
  }

  if (!authStore.session) {
    return navigateTo(
      {
        path: "/login",
        query: { returnTo: to.fullPath },
      },
      { replace: true }
    );
  }
});
