<script setup lang="ts">
import type { DemoTrip } from '@travelflow/shared/protocol';
import { money, tripDates } from '~/lib/ui';

const props = defineProps<{ trip: DemoTrip }>();
const include = reactive({ title: true, city: true, dates: true, budget: false });
const message = ref('');

const text = computed(() => {
  const lines: string[] = [];
  if (include.title) lines.push(props.trip.title);
  if (include.city) lines.push(`${props.trip.fromCity} → ${props.trip.toCity}`);
  if (include.dates) lines.push(tripDates(props.trip.startDate, props.trip.endDate));
  if (include.budget) lines.push(`预计费用 ${money(props.trip.estimatedFen)} · 批准预算 ${money(props.trip.budgetFen)}`);
  return lines.join('\n');
});

async function copy() {
  message.value = '';
  try {
    await navigator.clipboard.writeText(text.value);
    message.value = '已复制脱敏摘要';
  } catch {
    message.value = '复制失败，请手动选择下方文本复制';
  }
}
</script>

<template>
  <div class="grid min-w-0 gap-3 text-sm">
    <div class="flex flex-wrap gap-3 text-xs">
      <label class="flex min-h-9 items-center gap-1.5"><input v-model="include.title" type="checkbox" class="size-4 accent-[var(--primary)]" />标题</label>
      <label class="flex min-h-9 items-center gap-1.5"><input v-model="include.city" type="checkbox" class="size-4 accent-[var(--primary)]" />城市</label>
      <label class="flex min-h-9 items-center gap-1.5"><input v-model="include.dates" type="checkbox" class="size-4 accent-[var(--primary)]" />日期</label>
      <label class="flex min-h-9 items-center gap-1.5"><input v-model="include.budget" type="checkbox" class="size-4 accent-[var(--primary)]" />预算与费用</label>
    </div>
    <pre class="max-h-48 min-h-16 overflow-auto rounded-lg border border-border bg-muted/30 p-3 text-xs whitespace-pre-wrap select-text" aria-label="脱敏预览">{{ text }}</pre>
    <p class="text-[11px] text-muted-foreground">默认隐藏客户、联系人、订单号与票据原件；不生成公开分享链接，复制内容可继续手动编辑。</p>
    <div class="flex items-center gap-2">
      <UiButton size="sm" @click="copy">复制摘要</UiButton>
      <span class="text-xs text-muted-foreground" role="status">{{ message }}</span>
    </div>
  </div>
</template>
