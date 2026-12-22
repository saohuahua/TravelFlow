<script setup lang="ts">
import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, Clock3 } from 'lucide-vue-next';
import type { TraceSpan } from '@travelflow/shared/ai';
import { elapsed, traceFailed, traceKind, traceName, traceRows, traceState } from '~/lib/trace-view';
const props = defineProps<{ spans: TraceSpan[]; selected?: string }>();
const emit = defineEmits<{ select: [span: TraceSpan] }>();
const collapsed = ref(new Set<string>());
const failed = ref(false);
const rows = computed(() => traceRows(props.spans));
const failures = computed(() => rows.value.filter(({ span }) => traceFailed(span)));
const shown = computed(() => rows.value.filter(({ span, parents }) =>
  (failed.value ? traceFailed(span) || failures.value.some(row => row.parents.includes(span.spanId)) : true)
  && !parents.some((id) => collapsed.value.has(id))));
watch(() => props.selected, (id) => {
  const row = rows.value.find(({ span }) => span.spanId === id);
  if (row) collapsed.value = new Set([...collapsed.value].filter((key) => !row.parents.includes(key)));
}, { immediate: true });
function toggle(id: string) {
  const next = new Set(collapsed.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  collapsed.value = next;
}
function goFailure(step: number) {
  const n = failures.value.length;
  if (!n) return;
  const index = failures.value.findIndex(({ span }) => span.spanId === props.selected);
  const item = failures.value[index < 0 ? (step > 0 ? 0 : n - 1) : (index + step + n) % n];
  if (item) emit('select', item.span);
}
function key(event: KeyboardEvent, index: number) {
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  const row = shown.value[index];
  if (!row) return;
  if (event.key === 'ArrowLeft' && row.expandable && !collapsed.value.has(row.span.spanId)) return toggle(row.span.spanId);
  if (event.key === 'ArrowRight' && row.expandable && collapsed.value.has(row.span.spanId)) return toggle(row.span.spanId);
  const next = event.key === 'ArrowLeft' ? rows.value.find(({ span }) => span.spanId === row.parents.at(-1))
    : shown.value[index + (event.key === 'ArrowUp' ? -1 : 1)];
  if (!next) return;
  emit('select', next.span);
  nextTick(() => document.getElementById('trace-node-' + next.span.spanId)?.focus());
}
</script>

<template>
  <div class="grid gap-2" data-slot="trace">
    <div class="flex flex-wrap gap-1">
      <UiButton size="sm" variant="outline" :aria-pressed="failed" @click="failed = !failed">仅异常</UiButton>
      <UiButton size="sm" variant="ghost" :disabled="!failures.length" @click="goFailure(-1)">上一处异常</UiButton>
      <UiButton size="sm" variant="ghost" :disabled="!failures.length" @click="goFailure(1)">下一处异常</UiButton>
    </div>
    <p v-if="!shown.length" class="px-2 py-3 text-sm text-muted-foreground">{{ failed ? '本轮暂无异常节点' : '本轮暂无调用观测' }}</p>
    <ol role="tree" aria-label="调用树" class="grid gap-1">
      <li v-for="({ span, depth, expandable }, index) in shown" :key="span.spanId" role="none" class="flex items-center gap-0.5"
        :style="{ paddingInlineStart: Math.min(8, depth) * 13 + 'px' }">
        <UiButton v-if="expandable" size="sm" variant="ghost" class="w-7 px-0" :aria-label="collapsed.has(span.spanId) ? '展开调用' : '收起调用'"
          :aria-expanded="!collapsed.has(span.spanId)" tabindex="-1" @click="toggle(span.spanId)">
          <ChevronRight v-if="collapsed.has(span.spanId)" aria-hidden="true" /><ChevronDown v-else aria-hidden="true" />
        </UiButton>
        <UiButton :id="'trace-node-' + span.spanId" size="sm" variant="ghost" role="treeitem"
          :aria-level="depth + 1" :aria-selected="selected === span.spanId" :tabindex="selected === span.spanId || (!selected && index === 0) ? 0 : -1"
          :aria-expanded="expandable ? !collapsed.has(span.spanId) : undefined" :title="traceName(span)"
          class="min-w-0 flex-1 justify-start gap-2 border border-transparent px-2 font-normal"
          :class="selected === span.spanId && 'border-primary/40 bg-[var(--coral-soft)]'" @click="emit('select', span)" @keydown="key($event, index)">
          <CircleAlert v-if="traceFailed(span)" class="text-[var(--risk)]" aria-hidden="true" /><CircleCheck v-else-if="span.status === 'succeeded'" class="text-[var(--success)]" aria-hidden="true" /><Clock3 v-else aria-hidden="true" />
          <span class="grid min-w-0 flex-1 text-left"><span class="truncate font-medium">{{ traceName(span) }}</span>
            <span class="truncate text-[11px] text-muted-foreground">{{ traceKind[span.kind] }} · {{ elapsed(span) }}{{ span.attempt ? ' · #' + span.attempt : '' }}</span></span>
          <span class="text-[11px]" :class="traceFailed(span) && 'text-[var(--risk)]'">{{ traceState[span.status] }}</span>
        </UiButton>
      </li>
    </ol>
  </div>
</template>
