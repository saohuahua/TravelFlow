<script setup lang="ts">
import type { TripSteering } from '@travelflow/shared/trip';

defineProps<{ pending: boolean }>();
const emit = defineEmits<{ adjust: [intent: TripSteering['intent']] }>();
const kind = ref<TripSteering['intent']['kind']>('hotel_quote');
const scenario = ref<'A' | 'B'>('B');
const quote = ref('');
const date = ref('');
const keep = ref(false);
const quoteFen = computed(() => {
  if (!/^\d{1,5}(?:\.\d{1,2})?$/.test(quote.value)) return 0;
  const [yuan = '', fraction = ''] = quote.value.split('.');
  return Number(yuan) * 100 + Number(fraction.padEnd(2, '0'));
});
const valid = computed(() => kind.value === 'hotel_quote' ? quoteFen.value > 0 && quoteFen.value <= 1_000_000
  : kind.value === 'meeting_date' ? Boolean(date.value) : true);

function submit() {
  if (!valid.value) return;
  if (kind.value === 'hotel_quote') emit('adjust', { kind: kind.value, scenario: scenario.value, nightFen: quoteFen.value });
  else if (kind.value === 'meeting_date') emit('adjust', { kind: kind.value, date: date.value });
  else emit('adjust', { kind: kind.value, keepOriginalTicket: keep.value });
}
</script>

<template>
  <details class="mb-2 rounded-lg border border-border px-3 text-sm">
    <summary class="flex min-h-11 cursor-pointer items-center font-medium">调整试算条件</summary>
    <form class="grid gap-2 pb-3 sm:flex sm:flex-wrap sm:items-end" @submit.prevent="submit">
      <label class="grid gap-1">
        调整内容
        <select v-model="kind" class="min-h-11 rounded-md border border-border bg-background px-2">
          <option value="hotel_quote">新增住宿价格</option>
          <option value="meeting_date">会议日期</option>
          <option value="return_ticket">原返程机票</option>
        </select>
      </label>
      <template v-if="kind === 'hotel_quote'">
        <label class="grid gap-1">方案
          <select v-model="scenario" class="min-h-11 rounded-md border border-border bg-background px-2">
            <option value="A">A · 原酒店</option>
            <option value="B">B · 协议酒店</option>
          </select>
        </label>
        <label class="grid gap-1">每晚报价（元）
          <input v-model.trim="quote" inputmode="decimal" maxlength="8" class="min-h-11 w-full rounded-md border border-border px-2 sm:w-32">
        </label>
      </template>
      <label v-else-if="kind === 'meeting_date'" class="grid gap-1">新会议日期
        <input v-model="date" type="date" class="min-h-11 rounded-md border border-border px-2">
      </label>
      <label v-else class="flex min-h-11 items-center gap-2"><input v-model="keep" type="checkbox">保留原返程机票</label>
      <UiButton type="submit" variant="outline" class="min-h-11" :disabled="pending || !valid">重新试算</UiButton>
    </form>
  </details>
</template>
