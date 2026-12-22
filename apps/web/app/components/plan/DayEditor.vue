<script setup lang="ts">
import { ChevronDown, MapPin } from 'lucide-vue-next';
import type { PlanItem } from '@travelflow/shared/plan';
import { planKindLabels, planKinds } from '@travelflow/shared/plan';

const props = defineProps<{
  day: number;
  date?: string;
  items: PlanItem[];
  disabled?: boolean;
}>();
const emit = defineEmits<{
  'update:items': [items: PlanItem[]];
  'move-day': [payload: { id: string; toDay: number }];
}>();

const kindOptions = planKinds.map(kind => ({ value: kind, label: planKindLabels[kind] }));
const history = ref<PlanItem[][]>([]);
const error = ref('');
const expandedId = ref<string | null>(null);
const fallbackDate = computed(() => props.date ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date()));

function splitDateTime(raw?: string) {
  if (!raw) return { date: '', time: '' };
  const [d = '', t = ''] = raw.split('T');
  return { date: d, time: t.slice(0, 5) };
}

function formatTimeRange(item: PlanItem) {
  const s = splitDateTime(item.startAt);
  const e = splitDateTime(item.endAt);
  if (!s.time && !e.time) return '时间待定';
  if (s.time && e.time) return `${s.time}–${e.time}`;
  return s.time || `至 ${e.time}`;
}

function commit(next: PlanItem[]) {
  if (props.disabled) return;
  history.value = [...history.value.slice(-9), structuredClone(props.items)];
  emit('update:items', next.map((item, index) => ({ ...item, order: index })));
}

function itemError(merged: PlanItem): string {
  if (!merged.title.trim()) return '请填写安排标题';
  if (merged.startAt && merged.endAt && merged.endAt < merged.startAt) return '结束时间不能早于开始时间';
  return '';
}

function patch(item: PlanItem, change: Partial<PlanItem>) {
  const merged = { ...item, ...change };
  const nextError = itemError(merged);
  error.value = nextError;
  if (nextError) return;
  commit(props.items.map(row => (row.id === item.id ? merged : row)));
}

function patchDateOrTime(item: PlanItem, field: 'startAt' | 'endAt', part: 'date' | 'time', value: string) {
  const current = splitDateTime(item[field]);
  const nextDate = part === 'date' ? value : (current.date || fallbackDate.value);
  const nextTime = part === 'time' ? value : (current.time || '09:00');
  const combined = nextDate && nextTime ? `${nextDate}T${nextTime}` : '';
  const merged = { ...item, [field]: combined || undefined };
  const nextError = itemError(merged);
  error.value = nextError;
  if (nextError) return;
  commit(props.items.map(row => (row.id === item.id ? merged : row)));
}

function addItem() {
  if (props.disabled) return;
  const item: PlanItem = { id: crypto.randomUUID(), day: props.day, order: props.items.length, title: '新安排', kind: 'other', source: 'user' };
  expandedId.value = item.id;
  commit([...props.items, item]);
}

function removeItem(id: string) {
  if (expandedId.value === id) expandedId.value = null;
  commit(props.items.filter(item => item.id !== id));
}

function duplicate(item: PlanItem) {
  const copy: PlanItem = { ...item, id: crypto.randomUUID(), title: `${item.title}（副本）`.slice(0, 160), order: item.order + 1 };
  const next = [...props.items];
  next.splice(next.findIndex(row => row.id === item.id) + 1, 0, copy);
  expandedId.value = copy.id;
  commit(next);
}

function move(index: number, offset: number) {
  const target = index + offset;
  if (target < 0 || target >= props.items.length) return;
  const next = [...props.items];
  [next[index], next[target]] = [next[target]!, next[index]!];
  commit(next);
}

function undo() {
  const previous = history.value.pop();
  if (previous) emit('update:items', previous);
}

function moveToDay(item: PlanItem, delta: number) {
  const toDay = Math.min(60, Math.max(1, props.day + delta));
  if (toDay === props.day) return;
  emit('move-day', { id: item.id, toDay });
}
</script>

<template>
  <section class="grid gap-2 rounded-xl border border-border bg-background p-3" :aria-label="`第 ${day} 天安排`">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h4 class="text-sm font-semibold">
        第 {{ day }} 天
        <span v-if="date" class="ml-1 text-xs font-normal text-muted-foreground">{{ date }}</span>
      </h4>
      <div class="flex items-center gap-1">
        <UiButton v-if="history.length" size="sm" variant="ghost" :disabled="disabled" @click="undo">撤销</UiButton>
        <UiButton size="sm" variant="outline" :disabled="disabled" @click="addItem">添加安排</UiButton>
      </div>
    </header>
    <p v-if="!items.length" class="text-xs text-muted-foreground">这一天还没有安排。</p>
    <ul class="grid gap-2">
      <li v-for="(item, index) in items" :key="item.id" class="grid gap-2 rounded-lg border border-border/80 bg-card p-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm">
            <span class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">{{ formatTimeRange(item) }}</span>
            <span class="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">{{ planKindLabels[item.kind] }}</span>
            <span class="truncate font-medium text-foreground">{{ item.title }}</span>
            <span v-if="item.place" class="inline-flex items-center gap-1 truncate text-xs text-muted-foreground">
              <MapPin class="size-3 shrink-0" aria-hidden="true" />{{ item.place }}
            </span>
          </div>
          <UiButton type="button" size="sm" variant="ghost" class="h-8 gap-1 px-2 text-xs"
            :aria-expanded="expandedId === item.id" @click="expandedId = expandedId === item.id ? null : item.id">
            <span>{{ expandedId === item.id ? '收起' : '编辑' }}</span>
            <ChevronDown class="size-3.5 transition-transform" :class="expandedId === item.id ? 'rotate-180' : ''" aria-hidden="true" />
          </UiButton>
        </div>

        <div v-if="expandedId === item.id" class="grid gap-2 border-t border-border/70 pt-2.5">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
            <UiInput class="min-w-0 flex-1" :model-value="item.title" :disabled="disabled" aria-label="安排标题"
              @update:model-value="value => patch(item, { title: String(value ?? '') })" />
            <UiChoice class="w-full sm:w-32" label="安排类型" :options="kindOptions" :model-value="item.kind" :disabled="disabled"
              @update:model-value="value => patch(item, { kind: value as PlanItem['kind'] })" />
          </div>
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="grid gap-1 text-xs text-muted-foreground">
              <span>开始时间</span>
              <div class="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-1.5">
                <UiTravelDate label="开始日期" hide-label :model-value="splitDateTime(item.startAt).date || fallbackDate" :disabled="disabled"
                  @update:model-value="value => patchDateOrTime(item, 'startAt', 'date', String(value ?? ''))" />
                <UiInput type="time" :model-value="splitDateTime(item.startAt).time" :disabled="disabled" aria-label="开始时刻"
                  @update:model-value="value => patchDateOrTime(item, 'startAt', 'time', String(value ?? ''))" />
              </div>
            </div>
            <div class="grid gap-1 text-xs text-muted-foreground">
              <span>结束时间</span>
              <div class="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-1.5">
                <UiTravelDate label="结束日期" hide-label :model-value="splitDateTime(item.endAt).date || fallbackDate" :disabled="disabled"
                  @update:model-value="value => patchDateOrTime(item, 'endAt', 'date', String(value ?? ''))" />
                <UiInput type="time" :model-value="splitDateTime(item.endAt).time" :disabled="disabled" aria-label="结束时刻"
                  @update:model-value="value => patchDateOrTime(item, 'endAt', 'time', String(value ?? ''))" />
              </div>
            </div>
          </div>
          <UiInput :model-value="item.place ?? ''" :disabled="disabled" aria-label="地点"
            placeholder="地点（可选）" @update:model-value="value => patch(item, { place: String(value ?? '') || undefined })" />
          <UiTextarea :model-value="item.note ?? ''" :disabled="disabled" aria-label="备注" rows="2"
            placeholder="备注（默认不导出）" @update:model-value="value => patch(item, { note: value || undefined })" />
          <div class="flex flex-wrap items-center gap-1 text-xs">
            <UiButton size="sm" variant="ghost" :disabled="disabled || index === 0" @click="move(index, -1)">上移</UiButton>
            <UiButton size="sm" variant="ghost" :disabled="disabled || index === items.length - 1" @click="move(index, 1)">下移</UiButton>
            <UiButton size="sm" variant="ghost" :disabled="disabled" @click="moveToDay(item, -1)">前一天</UiButton>
            <UiButton size="sm" variant="ghost" :disabled="disabled" @click="moveToDay(item, 1)">后一天</UiButton>
            <UiButton size="sm" variant="ghost" :disabled="disabled" @click="duplicate(item)">复制</UiButton>
            <UiButton size="sm" variant="ghost" class="ml-auto text-[var(--risk)]" :disabled="disabled" @click="removeItem(item.id)">删除</UiButton>
          </div>
        </div>
      </li>
    </ul>
    <p v-if="error" role="alert" class="text-xs text-[var(--risk)]">{{ error }}</p>
  </section>
</template>
