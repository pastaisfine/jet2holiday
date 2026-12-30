import type { Ref } from "vue";

export type SwipeDirection = "yes" | "no";

export interface UseSwipeGestureOptions {
  /** Threshold in px before a drag commits as a swipe. Defaults to 96. */
  threshold?: number;
  /** Velocity threshold in px/ms for a quick flick. Defaults to 0.55. */
  velocityThreshold?: number;
  /** Optional element refs for the YES / NO stamp overlays (mutated directly, 0 Vue re-renders). */
  yesStampEl?: Ref<HTMLElement | null>;
  noStampEl?: Ref<HTMLElement | null>;
  /** Called once the card finishes flying off-screen (or fading under reduced motion). */
  onCommit: (dir: SwipeDirection) => void;
  /** Optional guard to disable dragging while busy/locked. */
  disabled?: Ref<boolean>;
}

/**
 * Zero-overhead swipe gesture driver using native Pointer Events + Web Animations API (WAAPI).
 * During a drag, only DOM `transform` and stamp `opacity` are mutated directly —
 * ZERO reactive Vue state changes occur per pointermove frame.
 */
export function useSwipeGesture(
  cardEl: Ref<HTMLElement | null>,
  options: UseSwipeGestureOptions
) {
  const threshold = options.threshold ?? 96;
  const velocityThreshold = options.velocityThreshold ?? 0.55;

  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let dx = 0;
  let dy = 0;
  let isDragging = false;
  let animating = false;

  const prefersReducedMotion = () =>
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function setStamps(x: number) {
    const progress = Math.min(1, Math.abs(x) / threshold);
    if (options.yesStampEl?.value) {
      options.yesStampEl.value.style.opacity = x > 0 ? String(progress) : "0";
    }
    if (options.noStampEl?.value) {
      options.noStampEl.value.style.opacity = x < 0 ? String(progress) : "0";
    }
  }

  function resetVisuals() {
    const el = cardEl.value;
    if (el) {
      el.style.transform = "";
      el.style.opacity = "";
      el.style.willChange = "";
    }
    setStamps(0);
  }

  function commitSwipe(dir: SwipeDirection) {
    const el = cardEl.value;
    if (!el || animating) return;
    animating = true;

    const sign = dir === "yes" ? 1 : -1;
    setStamps(sign * threshold);

    const reduced = prefersReducedMotion();
    const keyframes: Keyframe[] = reduced
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          {
            transform: el.style.transform || "translate3d(0, 0, 0) rotate(0deg)",
            opacity: 1,
          },
          {
            transform: `translate3d(${sign * Math.max(window.innerWidth * 0.9, 480)}px, ${dy + 40}px, 0) rotate(${sign * 22}deg)`,
            opacity: 0,
          },
        ];

    const anim = el.animate(keyframes, {
      duration: reduced ? 180 : 260,
      easing: reduced ? "linear" : "cubic-bezier(0.22, 1, 0.36, 1)",
      fill: "forwards",
    });

    anim.onfinish = () => {
      animating = false;
      anim.cancel();
      resetVisuals();
      options.onCommit(dir);
    };
  }

  function snapBack() {
    const el = cardEl.value;
    if (!el) return;
    setStamps(0);

    if (prefersReducedMotion()) {
      resetVisuals();
      return;
    }

    const anim = el.animate(
      [
        { transform: el.style.transform || "translate3d(0,0,0) rotate(0deg)" },
        { transform: "translate3d(0, 0, 0) rotate(0deg)" },
      ],
      {
        duration: 240,
        easing: "cubic-bezier(0.34, 1.56, 0.64, 1)",
      }
    );
    anim.onfinish = () => {
      resetVisuals();
    };
  }

  function onPointerDown(e: PointerEvent) {
    if (options.disabled?.value || animating) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const el = cardEl.value;
    if (!el) return;

    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    startTime = performance.now();
    dx = 0;
    dy = 0;
    isDragging = true;

    el.setPointerCapture?.(e.pointerId);
    el.style.willChange = "transform";
  }

  function onPointerMove(e: PointerEvent) {
    if (!isDragging || e.pointerId !== pointerId) return;
    const el = cardEl.value;
    if (!el) return;

    dx = e.clientX - startX;
    dy = (e.clientY - startY) * 0.25;
    const rot = Math.max(-18, Math.min(18, dx * 0.055));

    el.style.transform = `translate3d(${dx}px, ${dy}px, 0) rotate(${rot}deg)`;
    setStamps(dx);
  }

  function onPointerUp(e: PointerEvent) {
    if (!isDragging || e.pointerId !== pointerId) return;
    isDragging = false;
    pointerId = null;

    const elapsed = Math.max(1, performance.now() - startTime);
    const velocity = Math.abs(dx) / elapsed;

    if (Math.abs(dx) >= threshold || (Math.abs(dx) > 36 && velocity >= velocityThreshold)) {
      commitSwipe(dx > 0 ? "yes" : "no");
    } else {
      snapBack();
    }
  }

  function onPointerCancel(e: PointerEvent) {
    if (!isDragging || e.pointerId !== pointerId) return;
    isDragging = false;
    pointerId = null;
    snapBack();
  }

  function bind(el: HTMLElement) {
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", onPointerUp);
    el.addEventListener("pointercancel", onPointerCancel);
  }

  function unbind(el: HTMLElement) {
    el.removeEventListener("pointerdown", onPointerDown);
    el.removeEventListener("pointermove", onPointerMove);
    el.removeEventListener("pointerup", onPointerUp);
    el.removeEventListener("pointercancel", onPointerCancel);
  }

  watch(
    cardEl,
    (next, prev) => {
      if (prev) unbind(prev);
      if (next) bind(next);
    },
    { immediate: true }
  );

  onScopeDispose(() => {
    if (cardEl.value) unbind(cardEl.value);
  });

  return {
    /** Programmatically trigger a swipe (e.g. from action buttons or keyboard arrows). */
    swipe: commitSwipe,
  };
}
