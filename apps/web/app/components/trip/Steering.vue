<script setup lang="ts">
import { quoteToFen } from '~/lib/quote';
import { SlidersHorizontal } from 'lucide-vue-next';
import type { TripSteering } from '@travelflow/shared/trip';

defineProps<{ pending: boolean }>();
const emit = defineEmits<{ adjust: [intent: TripSteering['intent']] }>();
const kind = ref<TripSteering['intent']['kind']>('hotel_quote');
const scenario = ref<'A' | 'B'>('B');
const quote = ref('');
const date = ref('');
const keep = ref(false);
const quoteFen = computed(() => quoteToFen(quote.value));
const kindModel = computed({
  get: () => kind.value,
  set: (next: string) => {
    if (next !== 'hotel_quote' && next !== 'meeting_date' && next !== 'return_ticket') return;
    kind.value = next;
    if (next !== 'meeting_date') date.value = '';
    if (next !== 'return_ticket') keep.value = false;
  },
});
const scenarioModel = computed({
  get: () => scenario.value,
  set: (next: string) => {
    if (next === 'A' || next === 'B') scenario.value = next;
  },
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
  <details class="mb-2 rounded-xl border border-border bg-muted/25 px-3.5 text-sm">
    <summary class="flex min-h-11 cursor-pointer items-center gap-2 font-medium">
      <SlidersHorizontal class="size-4 text-primary" aria-hidden="true" />
      <span>调整试算条件</span>
      <span class="ml-auto text-xs font-normal text-muted-foreground">增量重算</span>
    </summary>
    <form class="grid gap-2 border-t border-border pt-3 pb-3.5 sm:flex sm:flex-wrap sm:items-end" @submit.prevent="submit">
      <UiChoice
        v-model="kindModel"
        label="调整内容"
        :options="[
          { value: 'hotel_quote', label: '新增住宿价格' },
          { value: 'meeting_date', label: '会议日期' },
          { value: 'return_ticket', label: '原返程机票' },
        ]"
      />
      <template v-if="kind === 'hotel_quote'">
        <UiChoice
          v-model="scenarioModel"
          label="方案"
          :options="[
            { value: 'A', label: 'A · 原酒店' },
            { value: 'B', label: 'B · 协议酒店' },
          ]"
        />
        <UiMoneyField v-model="quote" label="每晚报价（元）" class="sm:w-36" />
      </template>
      <UiTravelDate v-else-if="kind === 'meeting_date'" v-model="date" label="新会议日期" />
      <label v-else class="flex min-h-11 items-center gap-2 text-xs font-medium"><input v-model="keep" type="checkbox" class="size-4 accent-[var(--primary)]">保留原返程机票</label>
      <UiButton type="submit" variant="outline" class="min-h-11" :disabled="pending || !valid">重新试算</UiButton>
    </form>
  </details>
</template>
