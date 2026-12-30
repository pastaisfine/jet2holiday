<script setup lang="ts">
import type { Card } from "~/stores/deck";
import type { SwipeDirection } from "~/composables/useSwipeGesture";
import { useDeckPreloader } from "~/composables/useDeckPreloader";
import SwipeCard from "~/components/swipe/SwipeCard.vue";

const props = withDefaults(
  defineProps<{
    cards: readonly Card[];
    disabled?: boolean;
    canUndo?: boolean;
    undoBusy?: boolean;
    keyboardEnabled?: boolean;
  }>(),
  {
    disabled: false,
    canUndo: false,
    undoBusy: false,
    keyboardEnabled: true,
  }
);

const emit = defineEmits<{
  verdict: [dir: SwipeDirection, card: Card];
  detail: [card: Card];
  undo: [];
}>();

const cardsRef = computed(() => props.cards);
const zeroIndex = ref(0);

// Windowed [0, 3] LRU image preloader as the unswiped head advances.
useDeckPreloader(cardsRef, zeroIndex);

const visibleStack = computed(() => props.cards.slice(0, 3));
const topCard = computed(() => props.cards[0] ?? null);
const topCardRef = ref<InstanceType<typeof SwipeCard> | null>(null);
const inFlight = ref(false);

watch(
  () => props.cards[0]?.id,
  () => {
    inFlight.value = false;
  }
);

function setTopCardRef(el: unknown, index: number) {
  if (index === 0) {
    topCardRef.value = (el as InstanceType<typeof SwipeCard> | null) ?? null;
  }
}

function handleCardVerdict(dir: SwipeDirection, card: Card) {
  inFlight.value = false;
  emit("verdict", dir, card);
}

function triggerSwipe(dir: SwipeDirection) {
  if (props.disabled || inFlight.value || !topCard.value) return;
  inFlight.value = true;
  if (topCardRef.value?.swipe) {
    topCardRef.value.swipe(dir);
  } else {
    handleCardVerdict(dir, topCard.value);
  }
}

function openTopDetail() {
  if (!topCard.value) return;
  emit("detail", topCard.value);
}

function onKeyDown(e: KeyboardEvent) {
  if (!props.keyboardEnabled || props.disabled) return;
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  ) {
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  if (e.key === "ArrowLeft") {
    e.preventDefault();
    triggerSwipe("no");
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    triggerSwipe("yes");
  } else if ((e.key === "z" || e.key === "Z") && props.canUndo && !props.undoBusy) {
    e.preventDefault();
    emit("undo");
  }
}

onMounted(() => {
  window.addEventListener("keydown", onKeyDown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeyDown);
});

defineExpose({
  triggerSwipe,
});
</script>

<template>
  <div class="flex flex-col items-center">
    <!-- Card stack stage -->
    <div class="relative h-[460px] w-full max-w-[380px] sm:h-[510px]">
      <SwipeCard
        v-for="(card, index) in visibleStack"
        :key="card.id"
        :ref="(el) => setTopCardRef(el, index)"
        :card="card"
        :stacked="index"
        :disabled="disabled || inFlight"
        @verdict="(dir) => handleCardVerdict(dir, card)"
        @detail="emit('detail', card)"
      />
    </div>

    <!-- Tactile capsule action controls -->
    <div class="mt-7 flex items-center justify-center gap-4">
      <button
        type="button"
        aria-label="Skip place"
        :disabled="disabled || inFlight || !topCard"
        class="grid size-14 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--nom)] shadow-[var(--shadow)] transition-transform hover:scale-105 hover:border-[var(--nom)] active:scale-95 disabled:opacity-45 cursor-pointer"
        @click="triggerSwipe('no')"
      >
        <UIcon name="i-ph-x-bold" class="size-6" />
      </button>

      <button
        type="button"
        aria-label="Place details"
        :disabled="!topCard"
        class="grid size-12 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow)] transition-transform hover:scale-105 hover:border-[var(--fg)] active:scale-95 disabled:opacity-45 cursor-pointer"
        @click="openTopDetail"
      >
        <UIcon name="i-ph-info-bold" class="size-5" />
      </button>

      <button
        v-if="canUndo"
        type="button"
        aria-label="Undo last swipe"
        :disabled="undoBusy"
        class="grid size-12 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] shadow-[var(--shadow)] transition-transform hover:scale-105 hover:border-[var(--fg)] hover:text-[var(--fg)] active:scale-95 disabled:opacity-45 cursor-pointer"
        @click="emit('undo')"
      >
        <UIcon name="i-ph-arrow-u-up-left-bold" class="size-5" />
      </button>

      <button
        type="button"
        aria-label="Keep place"
        :disabled="disabled || inFlight || !topCard"
        class="grid size-14 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--gerund)] shadow-[var(--shadow)] transition-transform hover:scale-105 hover:border-[var(--gerund)] active:scale-95 disabled:opacity-45 cursor-pointer"
        @click="triggerSwipe('yes')"
      >
        <UIcon name="i-ph-heart-fill" class="size-6" />
      </button>
    </div>

    <!-- Subtle desktop keyboard hint -->
    <p class="mt-3 hidden items-center gap-2 font-mono text-[10.5px] tracking-[0.06em] text-[var(--muted)] uppercase md:flex">
      <span>← Skip</span>
      <span aria-hidden="true">·</span>
      <span>→ Keep</span>
      <template v-if="canUndo">
        <span aria-hidden="true">·</span>
        <span>Z Undo</span>
      </template>
    </p>
  </div>
</template>
