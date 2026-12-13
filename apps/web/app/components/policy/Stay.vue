<script setup lang="ts">
import { stayLabel } from '@travelflow/shared/assistant';
import type { PolicySimulationResult } from '@travelflow/shared/policy';
import type { DemoTrip } from '@travelflow/shared/protocol';
import { receiptEvidenceLabels, type ReceiptPrecheck } from '@travelflow/shared/receipt';
import { quoteToFen } from '~/lib/quote';
import { money } from '~/lib/ui';

const props = defineProps<{ question: string; trip?: DemoTrip; level?: string }>();
const text = props.question.replace(/\s/g, '');
const dates = Array.from(text.matchAll(/(20\d\d)[年-](\d{1,2})[月-](\d{1,2})/g),
  m => [m[1], m[2]!.padStart(2, '0'), m[3]!.padStart(2, '0')].join('-'));
const count = text.match(/(\d+|[一二两三四五六七八九十])晚/)?.[1]?.replace('两', '二');
const nights = ref(count ? Number(count) || '零一二三四五六七八九十'.indexOf(count) : 1);
const checkIn = ref(dates[0] ?? props.trip?.startDate ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date()));
function departure() {
  const end = Date.parse(checkIn.value) + nights.value * 86400000;
  return Number.isFinite(end) && nights.value > 0 && nights.value <= 366 ? new Date(end).toISOString().slice(0, 10) : '';
}
const checkOut = ref(dates[1] ?? departure());
function syncCount() {
  nights.value = (Date.parse(checkOut.value) - Date.parse(checkIn.value)) / 86400000 || 0;
}
syncCount();
const cities = [...new Set(text.match(/一线|二线|深圳|上海|北京|广州|杭州|南京|成都|武汉|长沙|西安|苏州|重庆|天津/g))];
const location = cities.length === 1 ? cities[0] : '';
const tier = ref(!location ? 0 : /深圳|上海|北京|广州|一线/.test(location) ? 1 : 2);
const prices = Array.from(text.matchAll(/(?:[¥￥](\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)元)/g), m => m[1] ?? m[2]);
const price = ref(prices.length === 1 ? prices[0]! : '');
const unit = ref(/每晚|每天|每日|元\/晚/.test(text) || !price.value ? 'night' : 'total');
const amount = computed(() => quoteToFen(price.value) * (unit.value === 'night' ? nights.value : 1));
const result = shallowRef<PolicySimulationResult>();
const error = ref('');
const busy = ref(false);
const evidence = ref('');
let epoch = 0;
watch([price, unit, checkIn, checkOut, tier, nights], () => {
  epoch++;
  result.value = undefined;
  busy.value = false;
  error.value = '';
}, { flush: 'sync' });
const valid = computed(() => props.level && tier.value && checkIn.value && checkOut.value && nights.value > 0
  && nights.value <= 366 && amount.value > 0 && amount.value <= 100000000);
async function calculate() {
  if (!valid.value || busy.value) return;
  const id = ++epoch;
  busy.value = true;
  error.value = '';
  try {
    const next = await $fetch<PolicySimulationResult>('/api/policies/simulate', { method: 'POST', body: {
      category: 'hotel', level: props.level, cityTier: tier.value, serviceDate: checkIn.value, checkOut: checkOut.value, amountFen: amount.value,
    } });
    if (epoch === id) result.value = next;
  } catch { if (epoch === id) error.value = '试算失败，请核对日期和金额后重试。'; }
  finally { if (epoch === id) busy.value = false; }
}
onMounted(async () => {
  if (valid.value) void calculate();
  if (!props.trip) return;
  try {
    const ledger = await $fetch<ReceiptPrecheck>('/api/trips/' + encodeURIComponent(props.trip.id) + '/receipt-precheck');
    const hotels = ledger.events.filter(e => e.category === 'hotel');
    const missing = [...new Set(hotels.flatMap(e => e.missing.map(k => receiptEvidenceLabels[k] ?? k)))];
    evidence.value = hotels.length ? ['行程中有 ' + hotels.length + ' 项住宿记录', ...missing].join(' · ') : '行程中暂无住宿凭证记录';
  } catch { evidence.value = '凭证状态暂不可用'; }
});
</script>

<template>
  <UiCard aria-label="住宿费用试算" class="grid min-w-0 gap-3 p-4 text-sm">
    <h3 class="font-semibold">个人住宿试算 · {{ level }} · 当前制度库</h3>
    <form class="grid min-w-0 grid-cols-2 gap-2" @submit.prevent="calculate">
      <label>城市等级<select v-model.number="tier"><option :value="0">请选择</option><option :value="1">一线</option><option :value="2">二线</option></select></label>
      <label>住宿晚数<input v-model.number="nights" type="number" min="1" max="366" @input="nights = Number(($event.target as HTMLInputElement).value); checkOut = departure()" /></label>
      <label>入住日期<input v-model="checkIn" type="date" @change="checkOut = departure()" /></label>
      <label>离店日期<input v-model="checkOut" type="date" @change="syncCount" /></label>
      <label>金额口径<select v-model="unit"><option value="night">每晚同价</option><option value="total">住宿总额</option></select></label>
      <label>住宿金额（元）<input v-model.trim="price" inputmode="decimal" /></label>
      <UiButton class="col-span-2 min-h-11" :disabled="busy || !valid">{{ busy ? '核对中…' : '重新试算' }}</UiButton>
    </form>
    <p v-if="error || !valid" role="status">{{ error || '请补全城市等级、有效入住日期和金额。' }}</p>
    <div v-if="result" role="status" class="grid gap-2 tabular-nums">
      <strong>{{ stayLabel(result.status) }} · 合计 {{ money(amount) }}</strong>
      <p>{{ result.explanation }}</p>
      <p v-if="result.status === 'exceeds_limit'">可降低报价，或保留超标原因与凭证，交由财务核对。</p>
      <details><summary class="cursor-pointer py-2">逐晚限额与制度原文</summary>
        <div v-for="night in result.nights" :key="night.date" class="flex flex-wrap items-center justify-between gap-1 border-t py-2">
          {{ night.date }} · {{ night.capFen === null ? '待核对' : money(night.capFen) }}
          <PolicyCitation v-for="source in result.sources.filter(s => s.applicableOn === night.date)" :key="source.versionId + source.anchorId" :source="source" />
        </div>
      </details>
    </div>
    <NuxtLink v-if="trip" class="text-primary" :to="'/trips/' + trip.id + '#receipt-upload'">{{ evidence }} · 核对凭证 →</NuxtLink>
    <p class="text-xs text-muted-foreground">按住宿总额比较，最终可报金额以审核为准。</p>
  </UiCard>
</template>

<style scoped>
label { display: grid; gap: .25rem; min-width: 0; }
input, select { border: 1px solid var(--border); border-radius: .6rem; min-height: 44px; padding-inline: .45rem; min-width: 0; width: 100%; background: var(--background); }
</style>
