import { defineStore } from "pinia";
import {
  getGroupPlanSnapshot,
  getPlanDay,
  loadGroupPlan,
  regenerateGroupPlan,
  rerouteDay,
  resetGroupPlan,
  saveValidatedPlan,
  startGroupPlan,
  subscribeGroupPlan,
} from "~/services/groupPlan";

export type GroupPlanPhase =
  | "idle"
  | "loading"
  | "planning"
  | "scheduling"
  | "ready"
  | "error";

export const usePlanStore = defineStore("plan", () => {
  const tripId = ref<string | null>(null);
  const phase = ref<GroupPlanPhase>("idle");
  // shallowRef avoids deep reactive proxy overhead on GeoJSON route coordinates and nested day stops.
  const plan = shallowRef<Record<string, any> | null>(null);
  const error = ref<string | null>(null);
  const scheduleProgress = ref<number | null>(null);

  function syncFromService() {
    const snap = getGroupPlanSnapshot();
    tripId.value = snap.tripId;
    phase.value = snap.phase as GroupPlanPhase;
    plan.value = snap.plan;
    error.value = snap.error;
    scheduleProgress.value = snap.scheduleProgress;
  }

  subscribeGroupPlan(syncFromService);
  syncFromService();

  const days = computed(() => plan.value?.validated_plan?.days || []);

  function dayByIndex(dayIndex: number) {
    return getPlanDay(plan.value, dayIndex);
  }

  return {
    tripId,
    phase,
    plan,
    error,
    scheduleProgress,
    days,
    dayByIndex,
    loadPlan: loadGroupPlan,
    startPlan: startGroupPlan,
    regeneratePlan: regenerateGroupPlan,
    rerouteDay,
    saveValidatedPlan,
    resetPlan: resetGroupPlan,
  };
});
