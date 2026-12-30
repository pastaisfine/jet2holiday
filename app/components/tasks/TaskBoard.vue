<script setup lang="ts">
import { canManageTask, groupTasks, taskMeta } from "~/services/tasks";

export interface BoardTask {
  id: string;
  tripId: string;
  title: string;
  description: string;
  status: "open" | "assigned" | "done" | string;
  createdBy: string;
  createdByName: string;
  createdByColor: string;
  assignedTo: string | null;
  assignedToName: string;
  assignedToColor: string;
  assignedBy: string | null;
  assignedByName: string;
  createdAt: string;
  updatedAt: string;
}

const props = withDefaults(
  defineProps<{
    tasks: BoardTask[];
    members: Array<{ userId: string; username: string }>;
    currentUserId?: string | null;
    leaderId?: string | null;
    busyTaskId?: string | null;
  }>(),
  {
    currentUserId: null,
    leaderId: null,
    busyTaskId: null,
  }
);

const emit = defineEmits<{
  accept: [taskId: string];
  assign: [taskId: string, assigneeId: string];
  complete: [taskId: string];
  release: [taskId: string];
  unassign: [taskId: string];
  remove: [taskId: string];
}>();

const assigningTaskId = ref<string | null>(null);

const grouped = computed(() => groupTasks(props.tasks));

const sections = computed(() =>
  [
    { key: "open", title: "Open", items: grouped.value.open },
    { key: "assigned", title: "Assigned", items: grouped.value.assigned },
    { key: "done", title: "Done", items: grouped.value.done },
  ].filter((sec) => sec.items.length > 0)
);

const memberOptions = computed(() =>
  props.members.map((m) => ({ label: m.username, value: m.userId }))
);

function statusLabel(status: string) {
  if (status === "done") return "Done ✓";
  if (status === "assigned") return "Assigned";
  return "Open";
}

function statusColor(status: string): "success" | "warning" | "neutral" {
  if (status === "done") return "success";
  if (status === "assigned") return "warning";
  return "neutral";
}

function handlePickAssignee(taskId: string, assigneeId: string) {
  if (!assigneeId) return;
  assigningTaskId.value = null;
  emit("assign", taskId, assigneeId);
}
</script>

<template>
  <div class="space-y-6">
    <div v-for="section in sections" :key="section.key" class="space-y-3">
      <div class="flex items-center gap-2">
        <h3 class="text-sm font-bold text-[var(--fg)]">{{ section.title }}</h3>
        <UBadge color="neutral" variant="subtle" size="xs" class="tabular-nums">
          {{ section.items.length }}
        </UBadge>
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <article
          v-for="task in section.items"
          :key="task.id"
          class="surface-card flex flex-col justify-between p-4 transition-opacity"
          :class="task.status === 'done' ? 'opacity-75' : ''"
        >
          <div>
            <div class="flex items-center justify-between gap-2">
              <UBadge :color="statusColor(task.status)" variant="subtle" size="xs">
                {{ statusLabel(task.status) }}
              </UBadge>
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-ph-x"
                :aria-label="`Remove task ${task.title}`"
                :disabled="busyTaskId === task.id"
                @click="emit('remove', task.id)"
              />
            </div>

            <div
              class="mt-2 text-[15px] font-bold text-[var(--fg)]"
              :class="task.status === 'done' ? 'line-through text-[var(--muted)]' : ''"
            >
              {{ task.title }}
            </div>
            <p v-if="task.description" class="mt-1 text-xs leading-relaxed text-[var(--muted)]">
              {{ task.description }}
            </p>
          </div>

          <div class="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
            <span class="text-[11px] font-medium text-[var(--muted)]">
              {{ taskMeta(task) }}
            </span>

            <div class="flex flex-wrap items-center gap-1.5">
              <!-- Open task actions -->
              <template v-if="task.status === 'open' && assigningTaskId !== task.id">
                <UButton
                  size="xs"
                  color="primary"
                  trailing-icon="i-ph-arrow-right"
                  :disabled="busyTaskId === task.id"
                  @click="emit('accept', task.id)"
                >
                  Accept
                </UButton>
                <UButton
                  v-if="canManageTask(task, currentUserId, leaderId)"
                  size="xs"
                  variant="outline"
                  color="neutral"
                  :disabled="busyTaskId === task.id"
                  @click="assigningTaskId = task.id"
                >
                  Assign…
                </UButton>
              </template>

              <!-- Inline member picker for delegation -->
              <div
                v-else-if="task.status === 'open' && assigningTaskId === task.id"
                class="flex items-center gap-1.5"
              >
                <USelect
                  :items="memberOptions"
                  value-key="value"
                  label-key="label"
                  placeholder="Pick a member…"
                  size="xs"
                  :aria-label="`Assign ${task.title} to a member`"
                  @update:model-value="(val) => handlePickAssignee(task.id, String(val))"
                />
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  :disabled="busyTaskId === task.id"
                  @click="assigningTaskId = null"
                >
                  Cancel
                </UButton>
              </div>

              <!-- Assigned task actions -->
              <template v-else-if="task.status === 'assigned'">
                <UButton
                  v-if="task.assignedTo === currentUserId || canManageTask(task, currentUserId, leaderId)"
                  size="xs"
                  variant="outline"
                  color="success"
                  icon="i-ph-check"
                  :disabled="busyTaskId === task.id"
                  @click="emit('complete', task.id)"
                >
                  Mark done
                </UButton>
                <UButton
                  v-if="task.assignedTo === currentUserId"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  :disabled="busyTaskId === task.id"
                  @click="emit('release', task.id)"
                >
                  Release
                </UButton>
                <UButton
                  v-else-if="canManageTask(task, currentUserId, leaderId)"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  :disabled="busyTaskId === task.id"
                  @click="emit('unassign', task.id)"
                >
                  Unassign
                </UButton>
              </template>
            </div>
          </div>
        </article>
      </div>
    </div>
  </div>
</template>
