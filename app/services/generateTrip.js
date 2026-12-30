import { supabase } from "../lib/supabase";
import { getPublicEnv } from "../lib/runtimeEnv";
import { normaliseDays } from "../lib/cardTargets";
import { CLIENT_FAILURE, DECK_FAILURE } from "../lib/deckFailure";
import { dayCount } from "../utils/date";
import {
  buildDeckId,
  getDeck,
  getDeckCards,
  subscribeDeckCards,
  subscribeDeckStatus,
} from "./tripService";

let state = {
  deckId: null,
  phase: "idle",
  expectedCount: 0,
  cards: [],
  error: null,
  errorCode: null,
};

const listeners = new Set();
let unsubscribers = [];

function emit(patch) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn(state));
}

export function subscribePipeline(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getPipelineSnapshot() {
  return state;
}

function teardown() {
  unsubscribers.forEach((fn) => {
    try {
      fn();
    } catch {
      // Channel may already be closed.
    }
  });
  unsubscribers = [];
}

function resetState() {
  state = {
    deckId: null,
    phase: "idle",
    expectedCount: 0,
    cards: [],
    error: null,
    errorCode: null,
  };
  listeners.forEach((fn) => fn(state));
}

export function resetPipeline() {
  teardown();
  resetState();
}

export async function startPipeline({
  destination,
  startDate,
  endDate,
  preferences,
  tripId,
  force = false,
}) {
  teardown();
  const finalDest = (destination || "").trim() || "Lisbon, Portugal";
  const tripDays = normaliseDays(startDate && endDate ? dayCount(startDate, endDate) : null);
  const deckId = buildDeckId(finalDest, preferences, tripDays);

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) {
    resetState();
    emit({ phase: "error", error: "Not signed in", errorCode: CLIENT_FAILURE.NOT_SIGNED_IN });
    return null;
  }

  emit({ deckId, phase: "generating", expectedCount: 0, cards: [], error: null, errorCode: null });

  const watch = (id) => {
    unsubscribers.push(
      subscribeDeckCards(id, (card) => {
        if (state.cards.some((c) => c.id === card.id)) return;
        emit({ cards: [...state.cards, card] });
      })
    );

    unsubscribers.push(
      subscribeDeckStatus(id, (deck) => {
        if (deck.location_count) {
          emit({ expectedCount: deck.location_count });
        }
        if (deck.status === "ready") {
          emit({
            phase: "done",
            expectedCount: state.expectedCount || deck.card_count || 0,
            error: null,
            errorCode: null,
          });
          // Auto-unsubscribe immediately once the deck is ready to avoid leaking Realtime channels.
          teardown();
        } else if (deck.status === "failed") {
          emit({
            phase: state.cards.length > 0 ? "done" : "error",
            error: deck.error_message,
            errorCode: deck.error_code || DECK_FAILURE.UNKNOWN,
          });
          teardown();
        }
      })
    );
  };

  watch(deckId);

  const read = await getDeck(deckId);
  if (!read.ok) {
    emit({
      phase: state.cards.length > 0 ? "done" : "error",
      error: `Deck read failed: ${deckId}`,
      errorCode: CLIENT_FAILURE.READ_FAILED,
    });
    teardown();
    return deckId;
  }

  const existing = read.deck;
  if (existing) {
    const cards = await getDeckCards(deckId);
    if (existing.location_count) emit({ expectedCount: existing.location_count });
    if (cards.length > 0) emit({ cards });

    if (existing.status === "ready" && !force) {
      emit({
        phase: "done",
        expectedCount: existing.location_count || cards.length,
        error: null,
        errorCode: null,
      });
      teardown();
      return deckId;
    }
  }

  try {
    const { generateTripUrl, supabaseAnonKey } = getPublicEnv();
    const res = await fetch(generateTripUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        apikey: supabaseAnonKey,
      },
      body: JSON.stringify({ destination: finalDest, startDate, endDate, preferences, deckId, tripId, force }),
    });

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      emit({
        phase: state.cards.length > 0 ? "done" : "error",
        error: payload.error || `Pipeline failed (${res.status})`,
        errorCode: payload.error_code || DECK_FAILURE.UNKNOWN,
      });
      teardown();
      return deckId;
    }

    if (payload.status === "ready") {
      emit({
        phase: "done",
        expectedCount: state.expectedCount || payload.count || 0,
        error: null,
        errorCode: null,
      });
      teardown();
    } else if (payload.status === "failed" && !payload.generated) {
      emit({
        phase: state.cards.length > 0 ? "done" : "error",
        error: payload.error,
        errorCode: payload.error_code || DECK_FAILURE.UNKNOWN,
      });
      teardown();
    } else if (payload.status === "pending" && state.cards.length === 0) {
      emit({
        phase: "error",
        error: "Someone else is generating this deck right now. Try again shortly.",
        errorCode: CLIENT_FAILURE.OTHER_USER_GENERATING,
      });
    }
  } catch (err) {
    console.warn("generate-trip request failed, relying on Realtime:", err);
    if (state.cards.length === 0) {
      emit({
        phase: "error",
        error: "Could not reach the trip generator",
        errorCode: CLIENT_FAILURE.UNREACHABLE,
      });
    }
  }

  return deckId;
}

export async function regeneratePipeline(options) {
  return startPipeline({ ...options, force: true });
}
