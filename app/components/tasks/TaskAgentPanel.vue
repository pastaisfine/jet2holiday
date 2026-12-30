<script setup lang="ts">
import { parseTasksFromMessage } from "~/services/taskAgent";
import { createTripTasks, resolveAssignees } from "~/services/tasks";

export interface MemberOption {
  userId: string;
  username: string;
}

interface PreviewTask {
  key: string;
  title: string;
  description: string;
  assignedTo: string | null;
  keep: boolean;
}

const props = defineProps<{
  tripId?: string | null;
  dest?: string;
  members: MemberOption[];
  currentUserId?: string | null;
  currentUsername?: string;
}>();

const emit = defineEmits<{
  created: [];
}>();

const message = ref("");
const preview = ref<PreviewTask[] | null>(null);
const loading = ref(false);
const saving = ref(false);
const error = ref("");
const logs = ref<string[]>([]);

const isRecording = ref(false);
const voiceBusy = ref(false);

let mediaRecorder: MediaRecorder | null = null;
let mediaStream: MediaStream | null = null;
let audioChunks: Blob[] = [];
let alive = true;

const logsQueue: string[] = [];
let logsInterval: ReturnType<typeof setInterval> | null = null;
const logsEndRef = ref<HTMLElement | null>(null);

const assigneeItems = computed(() => [
  { label: "Anyone — leave open", value: "__unassigned__" },
  ...props.members.map((m) => ({
    label: m.username,
    value: m.userId,
  })),
]);

const keptCount = computed(() =>
  (preview.value || []).filter((t) => t.keep && t.title.trim()).length
);

function startLogDrain() {
  stopLogDrain();
  logsInterval = setInterval(() => {
    if (logsQueue.length > 0) {
      const next = logsQueue.shift()!;
      logs.value = [...logs.value, next];
      nextTick(() => {
        logsEndRef.value?.scrollIntoView({ behavior: "auto" });
      });
    }
  }, 150);
}

function stopLogDrain() {
  if (logsInterval) {
    clearInterval(logsInterval);
    logsInterval = null;
  }
}

function flushLogs() {
  if (logsQueue.length > 0) {
    logs.value = [...logs.value, ...logsQueue.splice(0, logsQueue.length)];
  }
}

function cleanupRecorder() {
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
  if (mediaRecorder && mediaRecorder.state === "recording") {
    try {
      mediaRecorder.stop();
    } catch {
      // Ignore already-stopped recorder
    }
  }
  mediaRecorder = null;
}

onScopeDispose(() => {
  alive = false;
  stopLogDrain();
  cleanupRecorder();
});

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || "");
      const idx = dataUrl.indexOf(",");
      resolve(idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl);
    };
    reader.onerror = () => reject(new Error("Failed to read audio recording."));
    reader.readAsDataURL(blob);
  });
}

function buildTripContext() {
  return {
    tripId: props.tripId,
    destination: props.dest || "our destination",
    members: props.members.map((m) => ({ username: m.username })),
    self: props.currentUsername || "",
  };
}

async function runAgentParse(options: { audioBase64?: string; audioMimeType?: string } = {}) {
  const trimmed = message.value.trim();
  if (!trimmed && !options.audioBase64) return;

  loading.value = true;
  error.value = "";
  preview.value = null;
  logs.value = [];
  logsQueue.length = 0;
  startLogDrain();

  try {
    const parsed = await parseTasksFromMessage(
      trimmed,
      buildTripContext(),
      (newLog: string) => {
        logsQueue.push(newLog);
      },
      options
    );

    if (!alive) return;

    if (!parsed || parsed.length === 0) {
      error.value =
        "No tasks found — try describing what still needs to be booked or organised.";
    } else {
      preview.value = resolveAssignees(parsed, props.members).map((task: any) => ({
        ...task,
        key: crypto.randomUUID(),
        keep: true,
      }));
    }
  } catch (err: any) {
    if (!alive) return;
    error.value =
      err?.message || "Something went wrong. Check that the task agent is running.";
  } finally {
    loading.value = false;
    voiceBusy.value = false;
    stopLogDrain();
    flushLogs();
  }
}

async function handleParseText() {
  await runAgentParse();
}

async function startRecording() {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    error.value = "Voice recording is not supported in this browser.";
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType =
      typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";
    const recorder = new MediaRecorder(stream, { mimeType });

    mediaRecorder = recorder;
    mediaStream = stream;
    audioChunks = [];

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        audioChunks.push(event.data);
      }
    };

    recorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      mediaStream = null;
      if (!alive) return;

      const audioBlob = new Blob(audioChunks, { type: recorder.mimeType || "audio/webm" });
      if (audioBlob.size === 0) return;

      voiceBusy.value = true;
      try {
        const audioBase64 = await blobToBase64(audioBlob);
        await runAgentParse({
          audioBase64,
          audioMimeType: audioBlob.type || "audio/webm",
        });
      } catch (err: any) {
        error.value = err?.message || "Could not process voice recording.";
        voiceBusy.value = false;
      }
    };

    recorder.start();
    isRecording.value = true;
    error.value = "";
  } catch (err) {
    console.error("Error accessing microphone:", err);
    error.value = "Could not access microphone.";
  }
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.stop();
  }
  isRecording.value = false;
}

function toggleRecording() {
  if (isRecording.value) stopRecording();
  else startRecording();
}

function updatePreview(key: string, patch: Partial<PreviewTask>) {
  if (!preview.value) return;
  preview.value = preview.value.map((t) => (t.key === key ? { ...t, ...patch } : t));
}

async function handleConfirm() {
  if (!preview.value || !props.tripId || !props.currentUserId) return;
  const kept = preview.value.filter((t) => t.keep && t.title.trim());
  if (kept.length === 0) {
    preview.value = null;
    error.value = "Every task was unchecked — nothing was added.";
    return;
  }

  saving.value = true;
  error.value = "";
  try {
    await createTripTasks({
      tripId: props.tripId,
      userId: props.currentUserId,
      tasks: kept.map(({ title, description, assignedTo }) => ({
        title,
        description,
        assignedTo,
      })),
    });
    preview.value = null;
    logs.value = [];
    message.value = "";
    emit("created");
  } catch (err: any) {
    error.value = err?.message || "Could not add those tasks.";
  } finally {
    saving.value = false;
  }
}

function handleKeyDown(e: KeyboardEvent) {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    if (loading.value || voiceBusy.value || isRecording.value) return;
    handleParseText();
  }
}
</script>

<template>
  <div class="surface-card p-5 space-y-4">
    <div>
      <div class="flex items-center gap-2 text-base font-bold text-[var(--fg)]">
        <UIcon name="i-ph-check-circle-bold" class="size-5 text-[var(--gerund)]" />
        <span>Ask the task agent</span>
      </div>
      <p class="mt-1 text-xs text-[var(--muted)]">
        Type or record a voice note describing what still needs booking or organising — extracted in one step.
      </p>
    </div>

    <div class="flex items-stretch gap-2.5">
      <UTextarea
        v-model="message"
        :rows="3"
        placeholder='e.g. "The flight and hotel haven&apos;t been booked yet, and Priya still needs to sort transport."'
        :disabled="loading || voiceBusy"
        class="flex-1"
        @keydown="handleKeyDown"
      />

      <UButton
        :color="isRecording ? 'error' : 'neutral'"
        :variant="isRecording ? 'solid' : 'outline'"
        :icon="isRecording ? 'i-ph-stop-circle-fill' : 'i-ph-microphone'"
        :disabled="loading || voiceBusy"
        :title="isRecording ? 'Stop recording and extract tasks' : 'Record voice note'"
        :aria-label="isRecording ? 'Stop recording' : 'Record voice'"
        class="shrink-0 px-4"
        @click="toggleRecording"
      />
    </div>

    <div
      v-if="isRecording"
      class="flex items-center gap-2 text-xs font-semibold text-[var(--nom)]"
    >
      <span class="inline-block size-2 rounded-full bg-[var(--nom)] animate-pulse" />
      <span>Recording… tap stop to extract tasks directly.</span>
    </div>

    <div
      v-else-if="voiceBusy"
      class="flex items-center gap-2 text-xs text-[var(--muted)]"
    >
      <UIcon name="i-ph-circle-notch" class="size-4 animate-spin" />
      <span>Listening and extracting tasks…</span>
    </div>

    <UAlert v-if="error" color="error" variant="subtle" :description="error" />

    <UButton
      v-if="!preview"
      block
      color="primary"
      :loading="loading"
      :disabled="loading || voiceBusy || isRecording || !message.trim()"
      trailing-icon="i-ph-arrow-right"
      @click="handleParseText"
    >
      {{ loading ? "Parsing…" : "Parse tasks" }}
    </UButton>

    <!-- Streaming agent logs -->
    <div
      v-if="(logs.length > 0 || loading) && !preview"
      class="max-h-36 overflow-y-auto rounded-[12px] border border-[var(--border)] bg-[var(--bg-alt)] p-3 font-mono text-xs text-[var(--muted)]"
    >
      <div class="flex items-start gap-2">
        <UIcon v-if="loading" name="i-ph-circle-notch" class="mt-0.5 size-3.5 shrink-0 animate-spin" />
        <div class="space-y-1">
          <div v-for="(line, i) in logs" :key="i">{{ line }}</div>
          <div ref="logsEndRef" />
        </div>
      </div>
    </div>

    <!-- Editable draft preview -->
    <div v-if="preview" class="space-y-3 border-t border-[var(--border)] pt-4">
      <div class="text-xs font-semibold text-[var(--fg)]">
        Found {{ preview.length }} task{{ preview.length === 1 ? "" : "s" }} — review before adding:
      </div>

      <div class="space-y-2.5">
        <div
          v-for="item in preview"
          :key="item.key"
          class="rounded-[14px] border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-2"
        >
          <div class="flex items-center gap-2.5">
            <UCheckbox
              :model-value="item.keep"
              :aria-label="`Add ${item.title} to the board`"
              @update:model-value="(val) => updatePreview(item.key, { keep: Boolean(val) })"
            />
            <UInput
              :model-value="item.title"
              aria-label="Task title"
              class="flex-1"
              @update:model-value="(val) => updatePreview(item.key, { title: String(val) })"
            />
          </div>

          <p v-if="item.description" class="pl-7 text-xs text-[var(--muted)]">
            {{ item.description }}
          </p>

          <div class="pl-7">
            <USelect
              :model-value="item.assignedTo || '__unassigned__'"
              :items="assigneeItems"
              value-key="value"
              label-key="label"
              size="xs"
              :aria-label="`Who should take ${item.title}?`"
              @update:model-value="
                (val) =>
                  updatePreview(item.key, {
                    assignedTo: val === '__unassigned__' ? null : String(val),
                  })
              "
            />
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2 pt-1">
        <UButton
          color="primary"
          icon="i-ph-check-bold"
          :loading="saving"
          :disabled="saving || keptCount === 0"
          @click="handleConfirm"
        >
          Add {{ keptCount }} task{{ keptCount === 1 ? "" : "s" }} to board
        </UButton>
        <UButton
          variant="outline"
          color="neutral"
          :disabled="saving"
          @click="preview = null; error = ''"
        >
          Cancel
        </UButton>
      </div>
    </div>
  </div>
</template>
