<script setup lang="ts">
import { formatLeg } from "~/lib/scheduler";

export interface ScheduledStopItem {
  id: string;
  card_id?: string;
  name: string;
  area?: string;
  category?: string;
  description?: string;
  img?: string;
  t?: string;
  end?: string;
  late?: boolean;
  why?: string;
  leg?: { distanceMeters: number; durationMin: number; estimated?: boolean } | null;
}

const props = withDefaults(
  defineProps<{
    stops: ScheduledStopItem[];
    transportMode?: string;
    editable?: boolean;
    overflow?: boolean;
    endTime?: string;
    busy?: boolean;
  }>(),
  {
    transportMode: "walking",
    editable: false,
    overflow: false,
    endTime: "",
    busy: false,
  }
);

const emit = defineEmits<{
  edit: [action: "earlier" | "later" | "replace" | "remove", stop: ScheduledStopItem];
  addStop: [];
}>();

const CATEGORY_LABELS: Record<string, string> = {
  food: "Food",
  culture: "Attractions",
  nature: "Nature",
  shopping: "Shopping",
  nightlife: "Nightlife",
  wellness: "Wellness",
};

const expandedIds = ref<Record<string, boolean>>({});

function toggleExpand(id: string) {
  expandedIds.value = {
    ...expandedIds.value,
    [id]: !expandedIds.value[id],
  };
}

function categoryLabel(category?: string) {
  return (category && CATEGORY_LABELS[category]) || "Attractions";
}

function getStopMenuItems(stop: ScheduledStopItem, index: number) {
  return [
    [
      {
        label: "Replace stop",
        icon: "i-ph-swap",
        onSelect: () => emit("edit", "replace", stop),
      },
      {
        label: "Move earlier",
        icon: "i-ph-arrow-up",
        disabled: index === 0 || props.busy,
        onSelect: () => emit("edit", "earlier", stop),
      },
      {
        label: "Move later",
        icon: "i-ph-arrow-down",
        disabled: index === props.stops.length - 1 || props.busy,
        onSelect: () => emit("edit", "later", stop),
      },
    ],
    [
      {
        label: "Remove",
        icon: "i-ph-trash",
        color: "error" as const,
        onSelect: () => emit("edit", "remove", stop),
      },
    ],
  ];
}
</script>

<template>
  <div class="space-y-2">
    <div v-for="(stop, index) in stops" :key="stop.id" class="relative">
      <article
        class="rounded-[18px] border border-[var(--border)] bg-[var(--surface)] p-3.5 shadow-[var(--shadow)] transition-colors"
      >
        <div class="flex gap-3.5">
          <!-- Thumbnail button toggles expanded rationale -->
          <button
            type="button"
            class="relative h-20 w-20 shrink-0 overflow-hidden rounded-[14px] bg-[var(--bg-alt)] photo-frame cursor-pointer text-left"
            :aria-expanded="Boolean(expandedIds[stop.id])"
            :aria-label="`Toggle details for ${stop.name}`"
            @click="toggleExpand(stop.id)"
          >
            <img
              v-if="stop.img"
              :src="stop.img"
              :alt="stop.area ? `${stop.name}, ${stop.area}` : stop.name"
              referrerpolicy="no-referrer"
              loading="lazy"
              class="h-full w-full object-cover"
            />
            <div
              v-else
              class="flex h-full w-full items-center justify-center text-[var(--muted)]"
            >
              <UIcon name="i-ph-map-pin" class="size-6" />
            </div>
            <span
              class="absolute top-1.5 left-1.5 inline-flex size-5 items-center justify-center rounded-full bg-[var(--fg)] text-[11px] font-bold text-[var(--surface)] tabular-nums"
            >
              {{ index + 1 }}
            </span>
          </button>

          <!-- Stop Body -->
          <div class="min-w-0 flex-1">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="eyebrow">{{ categoryLabel(stop.category) }}</div>
                <button
                  type="button"
                  class="mt-0.5 block text-left text-[15px] font-bold leading-snug text-[var(--fg)] hover:underline cursor-pointer"
                  @click="toggleExpand(stop.id)"
                >
                  {{ index + 1 }}. {{ stop.name }}
                </button>
              </div>

              <!-- Leader edit actions (zero @dnd-kit: clean accessible buttons + menu) -->
              <div v-if="editable" class="flex items-center gap-1 shrink-0">
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-ph-arrow-up"
                  :disabled="index === 0 || busy"
                  :aria-label="`Move ${stop.name} earlier`"
                  title="Move earlier"
                  @click="emit('edit', 'earlier', stop)"
                />
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-ph-arrow-down"
                  :disabled="index === stops.length - 1 || busy"
                  :aria-label="`Move ${stop.name} later`"
                  title="Move later"
                  @click="emit('edit', 'later', stop)"
                />
                <UDropdownMenu :items="getStopMenuItems(stop, index)">
                  <UButton
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    icon="i-ph-pencil-simple"
                    :disabled="busy"
                    :aria-label="`Edit ${stop.name}`"
                  />
                </UDropdownMenu>
              </div>
            </div>

            <div class="mt-1 flex flex-wrap items-center gap-2 text-xs">
              <span
                class="font-mono font-semibold tabular-nums"
                :class="stop.late ? 'text-[var(--nom)]' : 'text-[var(--muted)]'"
              >
                {{ stop.t }} – {{ stop.end }}
              </span>
              <UBadge
                v-if="stop.late"
                color="error"
                variant="subtle"
                size="xs"
                icon="i-ph-warning-circle"
              >
                Tight day
              </UBadge>
              <span v-if="stop.area" class="text-[var(--muted)] truncate">
                · {{ stop.area }}
              </span>
            </div>

            <p class="mt-1.5 text-xs leading-relaxed text-[var(--muted)] line-clamp-2">
              {{ stop.description || "No description recorded for this place." }}
            </p>

            <div
              v-if="expandedIds[stop.id] && stop.why"
              class="mt-2 flex items-start gap-1.5 rounded-[10px] bg-[var(--accent-soft)] px-2.5 py-1.5 text-xs text-[var(--fg)]"
            >
              <UIcon name="i-ph-sparkle-fill" class="mt-0.5 size-3.5 shrink-0 text-[var(--accent-deep)]" />
              <span>{{ stop.why }}</span>
            </div>
          </div>
        </div>
      </article>

      <!-- Route leg connector -->
      <div
        v-if="index < stops.length - 1"
        class="ml-7 flex items-center gap-2 border-l-2 border-dashed border-[var(--border)] py-2 pl-4 text-xs text-[var(--muted)]"
      >
        <UIcon
          :name="transportMode === 'driving' ? 'i-ph-car' : 'i-ph-person-simple-walk'"
          class="size-3.5 shrink-0"
        />
        <span v-if="formatLeg(stop.leg)" class="font-mono tabular-nums">
          {{ formatLeg(stop.leg) }}
        </span>
        <span v-else class="italic">Route details unavailable</span>
      </div>
    </div>

    <div v-if="editable" class="pt-2">
      <UButton
        block
        variant="outline"
        color="neutral"
        icon="i-ph-plus-bold"
        :disabled="busy"
        @click="emit('addStop')"
      >
        Add stop
      </UButton>
    </div>

    <UAlert
      v-if="overflow"
      color="warning"
      variant="subtle"
      icon="i-ph-warning-circle"
      :description="`This day is packed past ${endTime}. Remove a stop or shorten one to keep it comfortable.`"
      class="mt-3"
    />
  </div>
</template>
