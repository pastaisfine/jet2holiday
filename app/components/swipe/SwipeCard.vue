<script setup lang="ts">
import type { Card } from "~/stores/deck";
import { useSwipeGesture, type SwipeDirection } from "~/composables/useSwipeGesture";

const props = withDefaults(
  defineProps<{
    card: Card;
    stacked?: number;
    disabled?: boolean;
  }>(),
  {
    stacked: 0,
    disabled: false,
  }
);

const emit = defineEmits<{
  verdict: [dir: SwipeDirection];
  detail: [];
}>();

const cardEl = ref<HTMLElement | null>(null);
const yesStampEl = ref<HTMLElement | null>(null);
const noStampEl = ref<HTMLElement | null>(null);
const imgFailed = ref(false);

watch(
  () => props.card.id,
  () => {
    imgFailed.value = false;
  }
);

const gestureDisabled = computed(() => Boolean(props.disabled) || props.stacked !== 0);

const { swipe } = useSwipeGesture(cardEl, {
  threshold: 92,
  velocityThreshold: 0.52,
  yesStampEl,
  noStampEl,
  disabled: gestureDisabled,
  onCommit: (dir) => emit("verdict", dir),
});

let downX = 0;
let downY = 0;
let trackingTap = false;

function onPointerDown(e: PointerEvent) {
  if (gestureDisabled.value) return;
  downX = e.clientX;
  downY = e.clientY;
  trackingTap = true;
}

function onPointerUp(e: PointerEvent) {
  if (!trackingTap || gestureDisabled.value) return;
  trackingTap = false;
  const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
  if (dist < 8) {
    emit("detail");
  }
}

function onPointerCancel() {
  trackingTap = false;
}

const durationLabel = computed(() => {
  const mins = props.card.estimatedDuration;
  if (mins == null) return "";
  return mins < 60 ? `${mins} min` : `${Math.round((mins / 60) * 10) / 10} hr`;
});

const stackStyle = computed(() => {
  if (props.stacked <= 0) {
    return { zIndex: 30 };
  }
  return {
    zIndex: 30 - props.stacked,
    transform: `translate3d(0, ${props.stacked * 10}px, 0) scale(${1 - props.stacked * 0.035})`,
  };
});

defineExpose({
  swipe,
});
</script>

<template>
  <article
    ref="cardEl"
    class="absolute inset-0 overflow-hidden rounded-[24px] bg-[var(--fg)] photo-frame shadow-[var(--shadow-lift)] select-none"
    :class="
      stacked === 0
        ? 'touch-none cursor-grab active:cursor-grabbing'
        : 'pointer-events-none transition-transform duration-200 ease-out'
    "
    :style="stackStyle"
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
  >
    <!-- Full-bleed destination photography (only inside the swipe card) -->
    <div class="absolute inset-0 z-0 bg-[var(--fg)]">
      <img
        v-if="card.img && !imgFailed"
        :src="card.img"
        :alt="card.area ? `${card.name}, ${card.area}` : card.name"
        referrerpolicy="no-referrer"
        draggable="false"
        class="size-full object-cover"
        @error="imgFailed = true"
      >
      <div
        v-else
        class="grid size-full place-items-center bg-[var(--fg)] text-[var(--on-photo)]/50"
      >
        <UIcon name="i-ph-mountains-duotone" class="size-14" />
      </div>

      <!-- Crisp dark scrim for --on-photo legibility -->
      <div
        class="pointer-events-none absolute inset-0"
        style="background: linear-gradient(180deg, rgba(20, 31, 18, 0.28) 0%, transparent 26%, rgba(20, 31, 18, 0.45) 58%, rgba(20, 31, 18, 0.94) 100%)"
      />
    </div>

    <!-- Top metadata pills (semi-opaque, zero backdrop-filter) -->
    <div class="relative z-10 flex flex-wrap items-center gap-1.5 p-4">
      <span
        v-if="card.cat?.length"
        class="inline-flex items-center rounded-full border border-white/20 bg-black/55 px-2.5 py-1 text-[11px] font-semibold tracking-tight text-[var(--on-photo)]"
      >
        {{ card.cat.join(" · ") }}
      </span>
      <span
        v-if="card.cost"
        class="inline-flex items-center rounded-full border border-white/20 bg-black/55 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-[var(--on-photo)]"
      >
        {{ card.cost }}
      </span>
      <span
        v-if="durationLabel"
        class="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/55 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-[var(--on-photo)]"
      >
        <UIcon name="i-ph-clock-bold" class="size-3" />
        {{ durationLabel }}
      </span>
    </div>

    <!-- Direct-DOM-mutated swipe verdict stamps (0 Vue re-renders per drag frame) -->
    <div
      ref="yesStampEl"
      class="pointer-events-none absolute top-14 left-5 z-20 -rotate-12 rounded-[10px] border-[3px] border-[var(--gerund)] bg-black/55 px-3.5 py-1 font-mono text-2xl font-extrabold tracking-[0.14em] text-[var(--gerund)] uppercase"
      style="opacity: 0"
      aria-hidden="true"
    >
      GO
    </div>

    <div
      ref="noStampEl"
      class="pointer-events-none absolute top-14 right-5 z-20 rotate-12 rounded-[10px] border-[3px] border-[var(--nom)] bg-black/55 px-3.5 py-1 font-mono text-2xl font-extrabold tracking-[0.14em] text-[var(--nom)] uppercase"
      style="opacity: 0"
      aria-hidden="true"
    >
      SKIP
    </div>

    <!-- Bottom editorial caption over scrim -->
    <div class="absolute inset-x-0 bottom-0 z-10 p-5 text-[var(--on-photo)]">
      <h2
        class="h-display text-[26px] sm:text-[28px] leading-[1.08] text-[var(--on-photo)]"
        style="text-shadow: 0 2px 12px rgba(20, 31, 18, 0.55)"
      >
        {{ card.name }}
      </h2>

      <div
        v-if="card.area"
        class="mt-1.5 font-mono text-[11px] font-semibold tracking-[0.11em] text-[var(--on-photo)]/85 uppercase"
      >
        {{ card.area }}
      </div>

      <p
        v-if="card.blurb"
        class="mt-2.5 line-clamp-2 text-sm leading-snug text-[var(--on-photo)]/90"
      >
        {{ card.blurb }}
      </p>

      <div
        v-if="stacked === 0"
        class="mt-3 inline-flex items-center gap-1 font-mono text-[10px] font-medium tracking-[0.08em] text-[var(--on-photo)]/70 uppercase"
      >
        <UIcon name="i-ph-info-bold" class="size-3" />
        <span>Tap card for details</span>
      </div>
    </div>
  </article>
</template>
