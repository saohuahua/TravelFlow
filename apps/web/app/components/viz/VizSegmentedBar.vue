<script setup lang="ts">
export interface VizSegment {
  id: string;
  label: string;
  value: number;
  color: string;
  hint?: string;
}

const props = withDefaults(defineProps<{
  segments: VizSegment[];
  total?: number;
  height?: number;
  label?: string;
  formatValue?: (value: number) => string;
  showLegend?: boolean;
}>(), {
  height: 10,
  label: '构成占比',
  showLegend: true,
});

const activeId = ref<string | null>(null);
const denominator = computed(() => {
  const sum = props.segments.reduce((acc, s) => acc + Math.max(0, s.value), 0);
  return Math.max(1, props.total ?? sum);
});

const computedSegments = computed(() =>
  props.segments.map((seg) => {
    const val = Math.max(0, seg.value);
    const pct = Math.min(100, (val / denominator.value) * 100);
    return {
      ...seg,
      val,
      pct,
      pctLabel: pct > 0 && pct < 1 ? '<1%' : `${Math.round(pct)}%`,
    };
  }),
);
</script>

<template>
  <div class="space-y-2" :aria-label="label">
    <div
      class="flex w-full overflow-hidden rounded-full bg-muted ring-1 ring-inset ring-border/70"
      :style="{ height: `${height}px` }"
      role="group"
      :aria-label="label"
    >
      <div
        v-for="seg in computedSegments"
        :key="seg.id"
        class="h-full transition-opacity first:rounded-l-full last:rounded-r-full"
        :class="[
          activeId && activeId !== seg.id ? 'opacity-35' : 'opacity-100',
          'border-r border-background/80 last:border-r-0',
        ]"
        :style="{ width: `${Math.max(seg.val > 0 ? 1.5 : 0, seg.pct)}%`, backgroundColor: seg.color }"
        :title="`${seg.label}：${formatValue ? formatValue(seg.val) : seg.val} (${seg.pctLabel})`"
        @mouseenter="activeId = seg.id"
        @mouseleave="activeId = null"
      />
    </div>
    <div v-if="showLegend" class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      <div
        v-for="seg in computedSegments"
        :key="seg.id"
        class="flex cursor-default items-center gap-1.5 rounded px-1 py-0.5 transition-colors"
        :class="activeId === seg.id ? 'bg-muted text-foreground' : 'text-muted-foreground'"
        @mouseenter="activeId = seg.id"
        @mouseleave="activeId = null"
      >
        <span class="size-2 shrink-0 rounded-full" :style="{ backgroundColor: seg.color }" aria-hidden="true" />
        <span class="font-medium text-foreground">{{ seg.label }}</span>
        <span class="tabular-nums">{{ formatValue ? formatValue(seg.val) : seg.val }}</span>
        <span class="text-[11px] text-muted-foreground tabular-nums">({{ seg.pctLabel }})</span>
      </div>
    </div>
  </div>
</template>
