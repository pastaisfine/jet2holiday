<script lang="ts">
export interface PreferenceFormValues {
  rhythm: string;
  density: string;
  dining: string;
  foodBudget: string;
  dietary: string[];
  requirements: string[];
  note: string;
}

export const EMPTY_PREFERENCES: PreferenceFormValues = {
  rhythm: "",
  density: "",
  dietary: [],
  requirements: [],
  dining: "",
  foodBudget: "",
  note: "",
};

const PREFERENCE_GROUPS: Array<{
  key: "rhythm" | "density" | "dining" | "foodBudget";
  label: string;
  options: string[];
}> = [
  {
    key: "rhythm",
    label: "Daily rhythm",
    options: ["Early start", "Balanced", "Relaxed mornings", "Flexible"],
  },
  {
    key: "density",
    label: "Itinerary density",
    options: ["Packed", "Balanced", "Unstructured", "Flexible"],
  },
  {
    key: "dining",
    label: "Dining style",
    options: ["Street food", "Cafes", "Quick service", "Fine dining", "Flexible"],
  },
  {
    key: "foodBudget",
    label: "Food budgeting",
    options: ["Value-focused", "Balanced", "Food is a highlight", "Flexible"],
  },
];

const DIETARY_OPTIONS = [
  "None",
  "Vegetarian",
  "Vegan",
  "Halal",
  "Kosher",
  "Gluten-free",
  "Dairy-free",
  "Nut allergy",
  "Other",
];
</script>

<script setup lang="ts">
const props = defineProps<{
  preferences: PreferenceFormValues;
  saving?: boolean;
}>();

const emit = defineEmits<{
  (e: "change", key: keyof PreferenceFormValues, value: string): void;
  (e: "dietary-toggle", option: string): void;
  (e: "skip"): void;
  (e: "save"): void;
}>();

function isDietarySelected(option: string) {
  return (props.preferences.dietary || []).includes(option);
}
</script>

<template>
  <div class="flex flex-col gap-5">
    <div>
      <p class="eyebrow">Before you swipe</p>
      <h3 class="h-display mt-1 text-xl text-[var(--fg)]">Your trip rhythm</h3>
      <p class="mt-1 text-sm text-[var(--muted)]">
        A few light preferences help us shape your recommendations later. You can skip this for now.
      </p>
    </div>

    <div v-for="group in PREFERENCE_GROUPS" :key="group.key" class="flex flex-col gap-2">
      <label class="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--muted)]">
        {{ group.label }}
      </label>
      <div class="flex flex-wrap gap-2">
        <button
          v-for="option in group.options"
          :key="option"
          type="button"
          class="rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
          :class="
            preferences[group.key] === option
              ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--surface)]'
              : 'border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] hover:border-[var(--fg)]'
          "
          @click="emit('change', group.key, option)"
        >
          {{ option }}
        </button>
      </div>
    </div>

    <div class="flex flex-col gap-2">
      <label class="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--muted)]">
        Dietary restrictions
      </label>
      <div class="flex flex-wrap gap-2">
        <button
          v-for="option in DIETARY_OPTIONS"
          :key="option"
          type="button"
          class="rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
          :class="
            isDietarySelected(option)
              ? 'border-[var(--fg)] bg-[var(--fg)] text-[var(--surface)]'
              : 'border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] hover:border-[var(--fg)]'
          "
          @click="emit('dietary-toggle', option)"
        >
          {{ option }}
        </button>
      </div>
    </div>

    <UFormField label="Notes (optional)">
      <UInput
        :model-value="preferences.note"
        placeholder="Allergies or requirements (optional)"
        size="lg"
        class="w-full"
        @update:model-value="emit('change', 'note', String($event ?? ''))"
      />
    </UFormField>

    <div class="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end pt-1">
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        :disabled="saving"
        @click="emit('skip')"
      >
        Skip for now
      </UButton>
      <UButton
        color="primary"
        size="lg"
        :loading="saving"
        @click="emit('save')"
      >
        Save preferences
      </UButton>
    </div>
  </div>
</template>
