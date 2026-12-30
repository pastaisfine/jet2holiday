<script setup lang="ts">
import { getTrip, getTripMembers } from "~/services/tripService";
import {
  acceptTask,
  assignTask,
  completeTask,
  deleteTask,
  getTripTasks,
  releaseTask,
  subscribeTripTasks,
  unassignTask,
} from "~/services/tasks";
import type { BoardTask } from "~/components/tasks/TaskBoard.vue";

const authStore = useAuthStore();
const tripStore = useTripStore();

const profile = computed(() => authStore.profile);
const currentUserId = computed(() => profile.value?.id || null);
const tripId = computed(() => tripStore.tripId);
const dest = computed(() => tripStore.dest);

const tasks = ref<BoardTask[]>([]);
const members = ref<Array<{ userId: string; username: string }>>([]);
const leaderId = ref<string | null>(null);
const loadingBoard = ref(true);
const boardError = ref("");
const busyTaskId = ref<string | null>(null);

const openCount = computed(
  () => tasks.value.filter((t) => t.status === "open").length
);

async function loadBoard() {
  const id = tripId.value;
  if (!id) {
    tasks.value = [];
    loadingBoard.value = false;
    return;
  }
  loadingBoard.value = true;
  try {
    tasks.value = await getTripTasks(id);
    boardError.value = "";
  } catch (err: any) {
    boardError.value = err?.message || "Could not load the board.";
  } finally {
    loadingBoard.value = false;
  }
}

let unsubTasks: (() => void) | null = null;

watch(
  tripId,
  async (id, _old, onCleanup) => {
    if (unsubTasks) {
      unsubTasks();
      unsubTasks = null;
    }

    if (!id) {
      tasks.value = [];
      members.value = [];
      leaderId.value = null;
      loadingBoard.value = false;
      return;
    }

    let active = true;
    loadBoard();

    const [roster, trip] = await Promise.all([getTripMembers(id), getTrip(id)]);
    if (active) {
      members.value = roster;
      leaderId.value = trip?.leader_id || null;
    }

    unsubTasks = subscribeTripTasks(id, loadBoard);

    onCleanup(() => {
      active = false;
      if (unsubTasks) {
        unsubTasks();
        unsubTasks = null;
      }
    });
  },
  { immediate: true }
);

onScopeDispose(() => {
  if (unsubTasks) {
    unsubTasks();
    unsubTasks = null;
  }
});

async function runAction(taskId: string, action: () => Promise<any>) {
  busyTaskId.value = taskId;
  boardError.value = "";
  try {
    await action();
    await loadBoard();
  } catch (err: any) {
    boardError.value = err?.message || "That did not work.";
  } finally {
    busyTaskId.value = null;
  }
}

function handleAccept(taskId: string) {
  if (!currentUserId.value) return;
  runAction(taskId, () => acceptTask(taskId, currentUserId.value));
}

function handleAssign(taskId: string, assigneeId: string) {
  if (!currentUserId.value) return;
  runAction(taskId, () => assignTask(taskId, assigneeId, currentUserId.value));
}

function handleComplete(taskId: string) {
  runAction(taskId, () => completeTask(taskId));
}

function handleRelease(taskId: string) {
  runAction(taskId, () => releaseTask(taskId));
}

function handleUnassign(taskId: string) {
  runAction(taskId, () => unassignTask(taskId));
}

function handleRemove(taskId: string) {
  runAction(taskId, () => deleteTask(taskId));
}
</script>

<template>
  <section class="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 space-y-6">
    <header>
      <h1 class="h-display text-3xl text-[var(--fg)]">Group Tasks</h1>
      <div class="eyebrow mt-1">
        Tell the agent what still needs doing — it will create tasks for the group.
      </div>
    </header>

    <TasksTaskAgentPanel
      :trip-id="tripId"
      :dest="dest"
      :members="members"
      :current-user-id="currentUserId"
      :current-username="profile?.username || ''"
      @created="loadBoard"
    />

    <div class="space-y-4">
      <div class="flex items-center gap-2">
        <h2 class="text-lg font-bold text-[var(--fg)]">Task board</h2>
        <UBadge v-if="openCount > 0" color="primary" variant="subtle" size="sm" class="tabular-nums">
          {{ openCount }} open
        </UBadge>
      </div>

      <UAlert v-if="boardError" color="error" variant="subtle" :description="boardError" />

      <div v-if="!tripId" class="surface-card p-6 text-center text-sm text-[var(--muted)]">
        Finish setting up a trip first — the board is shared with the people going on it.
      </div>

      <div v-else-if="loadingBoard" class="surface-card p-6 text-center text-sm text-[var(--muted)]">
        Loading the board…
      </div>

      <div v-else-if="tasks.length === 0" class="surface-card p-6 text-center text-sm text-[var(--muted)]">
        No tasks yet. Ask the agent above to create some!
      </div>

      <TasksTaskBoard
        v-else
        :tasks="tasks"
        :members="members"
        :current-user-id="currentUserId"
        :leader-id="leaderId"
        :busy-task-id="busyTaskId"
        @accept="handleAccept"
        @assign="handleAssign"
        @complete="handleComplete"
        @release="handleRelease"
        @unassign="handleUnassign"
        @remove="handleRemove"
      />
    </div>
  </section>
</template>
