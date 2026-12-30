import { setRuntimeEnv } from "~/lib/runtimeEnv";

export default defineNuxtPlugin(() => {
  const config = useRuntimeConfig();
  setRuntimeEnv(config.public);
});
