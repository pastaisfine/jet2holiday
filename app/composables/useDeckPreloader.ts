import type { Ref } from "vue";
import { preloadImage, isImageLoaded, isImageFailed } from "~/services/imagePreloader";

const WINDOW_AHEAD = 3;
const MAX_LRU = 24;

export interface DeckCardLike {
  id: string;
  img?: string;
}

/**
 * Windowed `[i, i + 3]` deck image preloader with a bounded 24-entry LRU tracker.
 * Prevents eagerly downloading all 30+ high-res destination photos at once.
 */
export function useDeckPreloader(
  cards: Ref<readonly DeckCardLike[]>,
  currentIndex: Ref<number>
) {
  const readySet = ref<Set<string>>(new Set());
  const lru = new Map<string, true>();

  function touchLru(url: string) {
    if (lru.has(url)) lru.delete(url);
    lru.set(url, true);
    while (lru.size > MAX_LRU) {
      const oldest = lru.keys().next().value;
      if (oldest) lru.delete(oldest);
    }
    readySet.value = new Set(lru.keys());
  }

  function preloadWindow(startIndex: number) {
    const list = cards.value;
    if (!list.length) return;

    const end = Math.min(list.length, startIndex + WINDOW_AHEAD + 1);
    for (let i = Math.max(0, startIndex); i < end; i += 1) {
      const url = list[i]?.img?.trim();
      if (!url) continue;

      if (isImageLoaded(url)) {
        touchLru(url);
        continue;
      }
      if (isImageFailed(url)) continue;

      preloadImage(url)
        .then(() => touchLru(url))
        .catch(() => {
          // Failed images degrade cleanly to card placeholder styling.
        });
    }
  }

  watch(
    [cards, currentIndex],
    ([, idx]) => {
      preloadWindow(idx);
    },
    { immediate: true }
  );

  function isReady(url?: string): boolean {
    if (!url) return false;
    const clean = url.trim();
    return clean.startsWith("/images/") || readySet.value.has(clean) || isImageLoaded(clean);
  }

  return {
    isReady,
    preloadWindow,
  };
}
