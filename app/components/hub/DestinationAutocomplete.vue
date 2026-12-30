<script setup lang="ts">
import { searchPlaces } from "~/services/placesAutocomplete";

interface PlaceSuggestion {
  placeId: string;
  mainText?: string;
  secondaryText?: string;
  description?: string;
}

const props = withDefaults(
  defineProps<{
    modelValue: string;
    placeholder?: string;
    disabled?: boolean;
    hint?: string;
  }>(),
  {
    placeholder: "Enter your destination",
    disabled: false,
    hint: "",
  }
);

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
  (e: "select", suggestion: PlaceSuggestion): void;
}>();

const suggestions = ref<PlaceSuggestion[]>([]);
const searching = ref(false);
const dropdownOpen = ref(false);
const activeIndex = ref(-1);

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let blurTimer: ReturnType<typeof setTimeout> | null = null;

const showList = computed(
  () => dropdownOpen.value && suggestions.value.length > 0 && !props.disabled
);

function clearTimers() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (blurTimer) {
    clearTimeout(blurTimer);
    blurTimer = null;
  }
}

onBeforeUnmount(clearTimers);

function onInput(value: string) {
  emit("update:modelValue", value);
  activeIndex.value = -1;

  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  if (value.trim().length < 2) {
    suggestions.value = [];
    dropdownOpen.value = false;
    searching.value = false;
    return;
  }

  debounceTimer = setTimeout(async () => {
    searching.value = true;
    try {
      const results = await searchPlaces(value);
      suggestions.value = Array.isArray(results) ? results.slice(0, 6) : [];
      dropdownOpen.value = suggestions.value.length > 0;
    } catch {
      suggestions.value = [];
      dropdownOpen.value = false;
    } finally {
      searching.value = false;
    }
  }, 320);
}

function pick(suggestion: PlaceSuggestion) {
  const label = suggestion.mainText || suggestion.description || "";
  emit("update:modelValue", label);
  emit("select", suggestion);
  suggestions.value = [];
  dropdownOpen.value = false;
  activeIndex.value = -1;
}

function onFocus() {
  if (blurTimer) {
    clearTimeout(blurTimer);
    blurTimer = null;
  }
  if (suggestions.value.length > 0 && !props.disabled) {
    dropdownOpen.value = true;
  }
}

function onBlur() {
  blurTimer = setTimeout(() => {
    dropdownOpen.value = false;
  }, 150);
}

function onKeydown(event: KeyboardEvent) {
  if (!showList.value) return;

  if (event.key === "ArrowDown") {
    event.preventDefault();
    activeIndex.value = (activeIndex.value + 1) % suggestions.value.length;
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    activeIndex.value =
      (activeIndex.value - 1 + suggestions.value.length) % suggestions.value.length;
  } else if (event.key === "Enter" && activeIndex.value >= 0) {
    event.preventDefault();
    const item = suggestions.value[activeIndex.value];
    if (item) pick(item);
  } else if (event.key === "Escape") {
    dropdownOpen.value = false;
  }
}
</script>

<template>
  <div class="relative">
    <UInput
      :model-value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      size="lg"
      icon="i-ph-globe-hemisphere-west-duotone"
      :loading="searching"
      class="w-full"
      autocomplete="off"
      role="combobox"
      :aria-expanded="showList"
      aria-autocomplete="list"
      @update:model-value="onInput"
      @focus="onFocus"
      @blur="onBlur"
      @keydown="onKeydown"
    />

    <div
      v-if="showList"
      role="listbox"
      class="absolute inset-x-0 top-full z-30 mt-1.5 overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-lift)]"
    >
      <button
        v-for="(item, index) in suggestions"
        :key="item.placeId || item.description || index"
        type="button"
        role="option"
        :aria-selected="index === activeIndex"
        class="flex w-full items-center gap-2.5 border-b border-[var(--border)] px-3.5 py-2.5 text-left text-sm transition-colors last:border-b-0 cursor-pointer"
        :class="
          index === activeIndex
            ? 'bg-[var(--bg-alt)] text-[var(--fg)]'
            : 'text-[var(--fg)] hover:bg-[var(--bg-alt)]'
        "
        @mousedown.prevent="pick(item)"
      >
        <UIcon name="i-ph-map-pin-bold" class="size-4 shrink-0 text-[var(--muted)]" />
        <span class="min-w-0 flex-1 truncate">
          <span class="font-medium">{{ item.mainText || item.description }}</span>
          <span
            v-if="item.secondaryText"
            class="ml-1.5 text-xs text-[var(--muted)]"
          >
            {{ item.secondaryText }}
          </span>
        </span>
      </button>
    </div>

    <p v-if="searching && !disabled" class="mt-1.5 text-xs text-[var(--muted)]">
      Searching destinations…
    </p>
    <p v-else-if="hint" class="mt-1.5 text-xs text-[var(--muted)]">
      {{ hint }}
    </p>
  </div>
</template>
