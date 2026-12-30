<script setup lang="ts">
import { canNativeShare, shareInviteLink } from "~/lib/inviteLink";

const props = defineProps<{
  open: boolean;
  link: string | null;
}>();

const emit = defineEmits<{
  (e: "update:open", value: boolean): void;
  (e: "dismiss"): void;
}>();

const result = ref<"shared" | "copied" | "none" | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);

const isOpen = computed({
  get: () => props.open,
  set: (val: boolean) => {
    emit("update:open", val);
    if (!val) emit("dismiss");
  },
});

watch(
  () => props.open,
  (open) => {
    if (!open) result.value = null;
  }
);

const nativeShareSupported = computed(() => canNativeShare());

const primaryLabel = computed(() => {
  if (result.value === "shared") return "Shared";
  if (result.value === "copied") return "Copied to clipboard";
  return nativeShareSupported.value ? "Share invite link" : "Copy invite link";
});

async function handleShare() {
  if (!props.link) return;
  const outcome = await shareInviteLink(props.link);
  result.value = outcome.method as "shared" | "copied" | "none";
  if (outcome.method === "none") {
    inputRef.value?.focus();
    inputRef.value?.select();
  }
}

function dismiss() {
  emit("update:open", false);
  emit("dismiss");
}
</script>

<template>
  <UModal
    v-model:open="isOpen"
    :ui="{ content: 'max-w-sm rounded-[24px] bg-[var(--surface)] ring-1 ring-[var(--border)] p-6' }"
  >
    <template #content>
      <div class="flex flex-col gap-4">
        <div
          class="grid size-10 place-items-center rounded-[12px] bg-[var(--accent-soft)] text-[var(--fg)]"
        >
          <UIcon name="i-ph-users-three-fill" class="size-5" />
        </div>

        <div>
          <h3 class="h-display text-lg text-[var(--fg)]">Invite your crew?</h3>
          <p class="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
            Send this link to the people you are travelling with. They sign in and swipe the same
            places, so the itinerary is built from everyone.
          </p>
        </div>

        <input
          ref="inputRef"
          type="text"
          readonly
          :value="link || ''"
          aria-label="Trip invite link"
          class="h-10 w-full rounded-[12px] border border-[var(--border)] bg-[var(--bg)] px-3 font-mono text-xs text-[var(--fg)] focus:outline-none"
          @focus="($event.target as HTMLInputElement)?.select()"
        >

        <div class="flex flex-col gap-2 pt-1">
          <UButton
            block
            size="lg"
            color="primary"
            :icon="result === 'copied' || result === 'shared' ? 'i-ph-check-bold' : 'i-ph-share-network-bold'"
            @click="handleShare"
          >
            {{ primaryLabel }}
          </UButton>

          <UButton
            block
            size="md"
            color="neutral"
            variant="outline"
            @click="dismiss"
          >
            Maybe later
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
