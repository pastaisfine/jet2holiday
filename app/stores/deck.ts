import { defineStore } from "pinia";
import { CARD_DATA } from "~/data/cards";
import {
  getPipelineSnapshot,
  regeneratePipeline as runRegeneratePipeline,
  resetPipeline as runResetPipeline,
  startPipeline as runStartPipeline,
  subscribePipeline,
} from "~/services/generateTrip";

export interface Card {
  id: string;
  deckCardId?: string;
  name: string;
  area?: string;
  cat?: string[];
  category?: string;
  cost?: string;
  img?: string;
  blurb?: string;
  likeR?: string[];
  noR?: string[];
  detail?: string[];
  lat?: number | null;
  lng?: number | null;
  styleHint?: string;
  rating?: number | null;
  reviewCount?: number | null;
  estimatedDuration?: number | null;
  address?: string;
  generated?: boolean;
}

export type PipelinePhase = "idle" | "generating" | "done" | "error";

export const useDeckStore = defineStore("deck", () => {
  const idx = ref(0);
  const likes = ref(0);
  const skips = ref(0);

  // shallowRef avoids deep reactive proxy wrapping on large arrays of POI cards.
  const addedCards = shallowRef<Card[]>([]);
  const pipelineCards = shallowRef<Card[]>([]);
  const pipelineDeckId = ref<string | null>(null);
  const pipelinePhase = ref<PipelinePhase>("idle");
  const expectedCount = ref(0);
  const pipelineError = ref<string | null>(null);
  const pipelineErrorCode = ref<string | null>(null);

  function syncFromPipeline() {
    const snap = getPipelineSnapshot();
    pipelineDeckId.value = snap.deckId;
    pipelinePhase.value = snap.phase as PipelinePhase;
    expectedCount.value = snap.expectedCount;
    pipelineCards.value = snap.cards as Card[];
    pipelineError.value = snap.error;
    pipelineErrorCode.value = snap.errorCode;
  }

  subscribePipeline(syncFromPipeline);
  syncFromPipeline();

  const allCards = computed<Card[]>(() => [...(CARD_DATA as Card[]), ...addedCards.value]);
  const finished = computed(() => idx.value >= allCards.value.length);

  function swipeCard(dir: "yes" | "no") {
    idx.value += 1;
    if (dir === "yes") likes.value += 1;
    else skips.value += 1;
  }

  function unswipeCard(dir: "yes" | "no") {
    idx.value = Math.max(0, idx.value - 1);
    if (dir === "yes") likes.value = Math.max(0, likes.value - 1);
    else skips.value = Math.max(0, skips.value - 1);
  }

  function appendCard(card: Card) {
    addedCards.value = [...addedCards.value, card];
  }

  function appendGeneratedCards(cards: Card[]) {
    if (!cards.length) return;
    const existingIds = new Set(addedCards.value.map((c) => c.id));
    const fresh = cards.filter((c) => !existingIds.has(c.id));
    if (!fresh.length) return;
    addedCards.value = [...addedCards.value, ...fresh];
  }

  function setAddedCards(cards: Card[]) {
    addedCards.value = cards;
  }

  function resetCounters() {
    idx.value = 0;
    likes.value = 0;
    skips.value = 0;
  }

  function resetDeck() {
    resetCounters();
    addedCards.value = [];
    runResetPipeline();
  }

  async function startPipeline(options: Parameters<typeof runStartPipeline>[0]) {
    return runStartPipeline(options);
  }

  async function regeneratePipeline(options: Parameters<typeof runRegeneratePipeline>[0]) {
    return runRegeneratePipeline(options);
  }

  return {
    idx,
    likes,
    skips,
    addedCards,
    pipelineCards,
    pipelineDeckId,
    pipelinePhase,
    expectedCount,
    pipelineError,
    pipelineErrorCode,
    allCards,
    finished,
    swipeCard,
    unswipeCard,
    appendCard,
    appendGeneratedCards,
    setAddedCards,
    resetCounters,
    resetDeck,
    startPipeline,
    regeneratePipeline,
  };
});
