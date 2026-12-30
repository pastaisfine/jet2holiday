<script setup lang="ts">
import type { Card } from "~/stores/deck";

const open = defineModel<boolean>("open", { default: false });

const props = defineProps<{
  card: Card | null;
}>();

const imgHidden = ref(false);

watch(
  () => props.card?.id,
  () => {
    imgHidden.value = false;
  }
);

const durationLabel = computed(() => {
  const mins = props.card?.estimatedDuration;
  if (mins == null) return "";
  return mins < 60 ? `${mins} min` : `${Math.round((mins / 60) * 10) / 10} hr`;
});

const highlightChips = computed(() => {
  if (!props.card) return [];
  return (props.card.likeR?.length ? props.card.likeR : props.card.noR || []).slice(0, 3);
});
</script>

<template>
  <UDrawer v-model:open="open" :title="card?.name || 'Place details'" :description="card?.area || ''">
    <template #content>
      <div v-if="card" class="mx-auto w-full max-w-lg overflow-y-auto px-5 pt-4 pb-8">
        <!-- Hero photo -->
        <div class="relative aspect-[16/10] w-full overflow-hidden rounded-[18px] bg-[var(--bg-alt)] photo-frame">
          <img
            v-if="card.img && !imgHidden"
            :src="card.img"
            :alt="card.area ? `${card.name}, ${card.area}` : card.name"
            referrerpolicy="no-referrer"
            class="size-full object-cover"
            @error="imgHidden = true"
          >
          <div
            v-else
            class="grid size-full place-items-center bg-[var(--bg-alt)] text-[var(--muted)]"
          >
            <UIcon name="i-ph-image-broken" class="size-10 opacity-50" />
          </div>

          <div
            class="pointer-events-none absolute inset-0"
            style="background: linear-gradient(180deg, rgba(25, 38, 24, 0.15) 0%, transparent 45%, rgba(25, 38, 24, 0.72) 100%)"
          />

          <button
            type="button"
            aria-label="Close details"
            class="absolute top-3 right-3 grid size-9 place-items-center rounded-full bg-black/55 text-[var(--on-photo)] transition-colors hover:bg-black/75 cursor-pointer"
            @click="open = false"
          >
            <UIcon name="i-ph-x-bold" class="size-4" />
          </button>

          <div v-if="card.rating != null" class="absolute bottom-3 left-3 inline-flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-[var(--on-photo)] tabular-nums">
            <UIcon name="i-ph-star-fill" class="size-3.5 text-[var(--accent)]" />
            <span>{{ card.rating }}</span>
            <span v-if="card.reviewCount != null" class="opacity-75">
              ({{ card.reviewCount.toLocaleString() }})
            </span>
          </div>
        </div>

        <!-- Title & metadata -->
        <div class="mt-4">
          <h2 class="h-display text-2xl text-[var(--fg)]">
            {{ card.name }}
          </h2>
          <p class="mt-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--muted)]">
            <span>{{ card.area || "Destination highlight" }}</span>
            <template v-if="card.cat?.length"> · {{ card.cat.join(" / ") }}</template>
            <template v-if="card.cost"> · {{ card.cost }}</template>
            <template v-if="durationLabel"> · {{ durationLabel }}</template>
          </p>
        </div>

        <!-- Blurb -->
        <p v-if="card.blurb" class="mt-3 text-sm leading-relaxed text-[var(--fg)]/85">
          {{ card.blurb }}
        </p>

        <!-- Highlight chips -->
        <div v-if="highlightChips.length > 0" class="mt-4 flex flex-wrap gap-2">
          <UBadge
            v-for="tag in highlightChips"
            :key="tag"
            color="neutral"
            variant="subtle"
            size="md"
            class="px-3 py-1 text-xs"
          >
            {{ tag }}
          </UBadge>
        </div>

        <!-- Detail bullets -->
        <ul
          v-if="card.detail?.length"
          class="mt-5 space-y-2 border-t border-[var(--border)] pt-4 text-sm text-[var(--muted)]"
        >
          <li v-for="(line, i) in card.detail" :key="i" class="flex items-start gap-2.5">
            <span class="mt-2 size-1.5 shrink-0 rounded-full bg-[var(--accent)]" aria-hidden="true" />
            <span class="leading-relaxed text-[var(--fg)]/90">{{ line }}</span>
          </li>
        </ul>

        <!-- Address -->
        <div
          v-if="card.address"
          class="mt-4 flex items-start gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs text-[var(--muted)]"
        >
          <UIcon name="i-ph-map-pin-bold" class="mt-0.5 size-4 shrink-0 text-[var(--fg)]" />
          <span>{{ card.address }}</span>
        </div>

        <div class="mt-6">
          <UButton color="neutral" variant="outline" block size="lg" @click="open = false">
            Back to deck
          </UButton>
        </div>
      </div>
    </template>
  </UDrawer>
</template>
