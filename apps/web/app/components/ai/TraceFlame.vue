<script setup lang="ts">
import type { TraceSpan } from '@travelflow/shared/ai';
import { elapsed, traceFailed, traceName, traceRows } from '~/lib/trace-view';
const props = defineProps<{ spans: TraceSpan[]; selected?: string }>();
const emit = defineEmits<{ select: [span: TraceSpan] }>();
const zoom = ref(1);
const view = useTemplateRef('view');
const rows = computed(() => traceRows(props.spans));
const origin = computed(() => rows.value.length ? Math.min(...rows.value.map(({ span }) => Date.parse(span.startAt))) : 0);
const extent = computed(() => Math.max(1, ...rows.value.map(({ span }) => Date.parse(span.endAt ?? span.startAt) - origin.value)));
const tracks = computed(() => {
  const ends: number[][] = [];
  const mapped = [...rows.value].sort((a, b) => a.depth - b.depth || a.span.startAt.localeCompare(b.span.startAt)).map(({ span, depth }) => {
    const start = Date.parse(span.startAt) - origin.value;
    const end = span.endAt ? Date.parse(span.endAt) - origin.value : start;
    const lanes = ends[depth] ?? (ends[depth] = []);
    const firstFree = lanes.findIndex((occupiedUntil) => occupiedUntil <= start);
    const lane = firstFree === -1 ? lanes.length : firstFree;
    lanes[lane] = Math.max(start + 1, end);
    return { span, depth, lane, start, end };
  });
  return mapped.map((item) => ({ ...item, track: ends.slice(0, item.depth).reduce((sum, lanes) => sum + lanes.length, 0) + item.lane }));
});
const height = computed(() => Math.max(1, ...tracks.value.map(({ track }) => track + 1)) * 34 + 24);
const percent = (value: number) => value * 100 / extent.value + '%';
function fit() {
  zoom.value = 1;
  if (view.value) view.value.scrollLeft = 0;
}
watch(() => props.selected, async (id) => {
  await nextTick();
  const container = view.value;
  const selected = tracks.value.find(({ span }) => span.spanId === id);
  if (container && selected) {
    const x = (selected.start / extent.value) * container.scrollWidth;
    if (x < container.scrollLeft || x > container.scrollLeft + container.clientWidth) container.scrollLeft = x - container.clientWidth / 3;
  }
});
</script>

<template>
  <div class="grid gap-2">
    <div class="flex flex-wrap gap-1" aria-label="火焰图工具">
      <UiButton size="sm" variant="outline" :disabled="zoom >= 16" @click="zoom *= 2">放大</UiButton>
      <UiButton size="sm" variant="outline" :disabled="zoom <= 1" @click="zoom /= 2">缩小</UiButton>
      <UiButton size="sm" variant="ghost" @click="fit">适配全程</UiButton>
      <UiButton size="sm" variant="ghost" aria-label="向左平移" @click="view?.scrollBy({ left: -160 })">←</UiButton>
      <UiButton size="sm" variant="ghost" aria-label="向右平移" @click="view?.scrollBy({ left: 160 })">→</UiButton>
    </div>
    <div ref="view" class="overflow-auto rounded-lg border bg-muted/30" tabindex="0" aria-label="相对开始时间火焰图">
      <div class="relative" :style="{ width: zoom * 100 + '%', height: height + 'px' }">
        <div v-for="tick in [0, .25, .5, .75, 1]" :key="tick" class="pointer-events-none absolute inset-y-0 border-l text-[10px] text-muted-foreground"
          :class="tick === 1 ? '-translate-x-full border-l-0 border-r' : ''" :style="{ left: tick * 100 + '%' }">{{ Math.round(tick * extent) }} ms</div>
        <button v-for="{ span, track, start, end } in tracks" :key="span.spanId" type="button" :aria-pressed="selected === span.spanId"
          :title="traceName(span) + ' · +' + start + ' ms · ' + elapsed(span)"
          :aria-label="traceName(span) + '，' + elapsed(span)"
          class="absolute h-7 min-w-3 overflow-hidden rounded border px-0.5 text-left text-[10px] font-medium whitespace-nowrap focus-visible:border-ring focus-visible:outline-none"
          :class="[traceFailed(span) ? 'border-[var(--risk)] bg-red-100 text-[var(--risk)]' : 'border-primary/30 bg-[var(--coral-soft)]',
            selected === span.spanId ? 'z-10 border-primary bg-primary/15' : '', !span.endAt ? 'border-r-dashed' : '']"
          :style="{ left: percent(start), top: track * 34 + 24 + 'px', width: percent(Math.max(0, end - start)) }" @click="emit('select', span)">
          {{ traceName(span) }}
        </button>
      </div>
    </div>
  </div>
</template>
