<script setup lang="ts">
import type { DecisionInput, DecisionRow, TripDecision, TripSteering } from '@travelflow/shared/trip';
import type { RunSnapshot } from '@travelflow/shared/protocol';
import { money, errorPayload } from '~/lib/ui';
import { resolvePreferences } from '@travelflow/shared/assistant';
import { quoteToFen } from '~/lib/quote';

const props = defineProps<{ question: string; tripId: string; run: RunSnapshot | null; editable?: boolean }>();
const emit = defineEmits<{ preview: [id: string]; adjust: [intent: TripSteering['intent']] }>();
const text = props.question.replace(/\s/g, '').replace(/(\d)[,，](?=\d{3}(?!\d))/g, '$1');
const budget = ref(text.match(/(?:预算|最多|控制在)[^\d]{0,6}(\d+(?:\.\d+)?)/)?.[1] ?? '');
const arrival = text.match(/(?:最晚|不晚于)([01]?\d|2[0-3]):[0-5]\d/)?.[0].replace(/^\D+/, '')
  ?? text.match(/([01]?\d|2[0-3]):[0-5]\d(?=前|到)/)?.[0] ?? (/晚上十点|22点/.test(text) ? '22:00' : '');
const preferences = resolvePreferences(null, {
  latestArrivalMinute: arrival ? Number(arrival.split(':')[0])*60 + Number(arrival.slice(-2)) : undefined,
  preferSameHotel: /允许换酒店|不保留原酒店|可以换酒店/.test(text) ? false :
    /保留原酒店|不换酒店|只住原酒店/.test(text) ? true : undefined,
});
const sameHotel = ref(preferences.preferSameHotel?.value ?? false);
const allowChange = ref(!/不(?:允许|接受|能|可|想)?改签|保留原机票/.test(text));
const acceptLate = ref(!/不(?:允许|接受|能|坐|想坐)?晚班/.test(text));
const initialTime = preferences.latestArrivalMinute ? arrival.padStart(5,'0') : '';
const latest = ref(initialTime);
function resetPreference(key: 'hotel' | 'time') {
  if (key === 'hotel') sameHotel.value = !sameHotel.value;
  else latest.value = latest.value ? '' : initialTime;
}
const date = ref(text.match(/20\d\d-\d\d-\d\d/)?.[0] ?? '');
const days = text.match(/(?:延期|推迟|延后)(\d+|[一二两三四五六七八九十])天/)?.[1]?.replace('两','二');
const extendDays = days ? Number(days) || '零一二三四五六七八九十'.indexOf(days) : undefined;
const conditions: Record<string,string> = { hotel: '允许换酒店', arrival: '放宽抵达时间', late: '接受晚班', ticket: '允许改签' };
const quoteA = ref('');
const quoteB = ref('');
const priority = ref<DecisionInput['priority']>(/最早|最快/.test(text) ? 'arrival' : /少改/.test(text) ? 'changes' : 'cost');
const fixture = ref(false);
const meetingEnd = text.match(/([01]\d|2[0-3]):[0-5]\d(?=结束|散会)/)?.[0];
const end = ref(meetingEnd ?? '17:00');
const minimumBuffer = text.match(/缓冲(?:至少)?(\d+)分/)?.[1];
const buffer = ref(Number(minimumBuffer ?? 60));
const data = shallowRef<TripDecision>();
const busy = ref(false);
const error = ref('');
const selected = ref('');
const picked = computed(() => data.value?.rows.find(r => r.id === selected.value));
const context = computed(() => {
  const run = props.run;
  if (!run || run.mode === 'replay' || (run.status !== 'waiting_approval' && run.approvals.some(a => a.status === 'applied')) || !run.blocks.some(b => b.kind === 'scenario_compare')) return;
  return { runId: run.runId, revision: run.revision };
});
const draft = computed<DecisionInput>(() => ({
  budgetFen: budget.value ? quoteToFen(budget.value) : undefined,
  sameHotel: sameHotel.value, allowChange: allowChange.value, acceptLate: acceptLate.value,
  latest: latest.value || undefined, priority: priority.value,
  ...(fixture.value ? { meetingEnd: end.value || undefined, buffer: buffer.value } : {
    meetingEnd, buffer: minimumBuffer ? Number(minimumBuffer) : undefined,
    context: context.value, extendDays: date.value ? undefined : extendDays, meetingDate: date.value || undefined,
    quotes: quoteA.value || quoteB.value ? { A: quoteToFen(quoteA.value) || undefined, B: quoteToFen(quoteB.value) || undefined } : undefined,
  }),
}));
const status = { blocked: '条件冲突', unknown: '待核实', eligible: '满足已知条件', needs_approval: '需财务审批' };
const labels = { cost: '费用最低', changes: '最少变动', arrival: '最早抵达', balanced: '综合比较' };
const recommended = computed(() => {
  const row = data.value?.rows.find(r => r.id === data.value?.frontier[0]);
  if (!row) return '暂无确认满足全部条件的方案';
  const route = row.arrivalText ? (row.id.startsWith('evening') ? '当晚返程 · ' : '次日返程 · ') : '';
  return labels[priority.value] + ' · ' + route + (row.hotel === 'same' ? '原酒店' : '协议酒店');
});
const notes = (row: DecisionRow) => [...row.reasons, ...row.risks];
const common = computed(() => {
  const rows = data.value?.rows ?? [];
  return rows[0] ? notes(rows[0]).filter(note => rows.every(r => notes(r).includes(note))) : [];
});
const distinct = (row: DecisionRow) => notes(row).filter(note => !common.value.includes(note)).join(' · ');
const combination = computed(() => {
  const result = data.value;
  if (!result || result.frontier.length) return;
  const row = result.rows.filter(r => !r.gapFen && r.reasons.length === r.relax.length)
    .sort((a,b) => a.relax.length - b.relax.length || a.totalFen - b.totalFen)[0];
  if (!row || row.relax.length < 2) return;
  return row.relax.map(key => key === 'arrival' ? '允许 ' + row.arrivalText + ' 抵达' : conditions[key]).join('、')
    + '，合计 ' + money(row.totalFen) + '。';
});
const dirty = ref(false);
const results = useTemplateRef('results');
let generation = 0;
let controller: AbortController | undefined;
watch(draft, () => {
  controller?.abort();
  generation++;
  busy.value = false;
  dirty.value = true;
  error.value = '';
}, { flush: 'sync' });
onScopeDispose(() => controller?.abort());
async function calculate() {
  if (busy.value) return;
  if ((budget.value && !quoteToFen(budget.value)) || (!fixture.value && [quoteA.value,quoteB.value].some(v => v && (!quoteToFen(v) || quoteToFen(v) > 1000000)))) {
    error.value = '请核对金额，报价须在 0.01 至 10000 元之间。';
    return;
  }
  const id = ++generation;
  controller = new AbortController();
  busy.value = true;
  error.value = '';
  try {
    const endpoint = fixture.value ? '/api/demo/decision' : '/api/trips/' + encodeURIComponent(props.tripId) + '/decision';
    const next = await $fetch<TripDecision>(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft.value), signal: controller.signal });
    if (id !== generation) return;
    const updated = !!data.value && dirty.value;
    data.value = next;
    selected.value = next.frontier[0] ?? next.rows.find(r => r.hotel === (sameHotel.value ? 'same' : 'alt'))?.id ?? '';
    dirty.value = false;
    if (updated) {
      await nextTick();
      results.value?.scrollIntoView({ block: 'nearest' });
    }
  } catch (cause) {
    if (id === generation) error.value = errorPayload(cause)?.message ?? '读取失败，请重试。';
  } finally { if (id === generation) busy.value = false; }
}
let original: (string | boolean)[] = [];
function switchBasis() {
  // Keep sample edits out of the employee's trial when leaving the experiment.
  const fields = [budget, sameHotel, allowChange, acceptLate, latest, priority] as const;
  if (!fixture.value) original = fields.map(field => field.value);
  else fields.forEach((field, i) => { field.value = original[i]!; });
  fixture.value = !fixture.value;
  data.value = undefined;
  void calculate();
}
onMounted(calculate);
</script>

<template>
  <UiCard aria-label="行程决策" class="grid min-w-0 grid-cols-1 gap-3 p-4 text-sm tabular-nums">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="font-semibold">{{ fixture ? '合成样本 · 只读探索' : '预算与返程条件' }}</h3>
      <button class="min-h-11 text-primary" @click="switchBasis">{{ fixture ? '返回行程试算' : '探索当晚返程样本' }}</button>
    </header>
    <div v-if="!fixture && (initialTime || preferences.preferSameHotel || latest || sameHotel)" class="flex flex-wrap items-center gap-2 text-xs">
      <span>仅本轮 · 不写入个人档案</span>
      <button v-if="initialTime || latest" class="min-h-10 rounded-lg bg-muted px-2" @click="resetPreference('time')">
        {{ latest ? '最晚 ' + latest + ' 抵达 · 忽略' : '恢复 ' + initialTime }}
      </button>
      <button v-if="preferences.preferSameHotel || sameHotel" class="min-h-10 rounded-lg bg-muted px-2" @click="resetPreference('hotel')">
        {{ sameHotel ? '原酒店 · 本次允许更换' : '允许换酒店 · 改为保留' }}
      </button>
    </div>
    <p v-if="fixture" class="rounded-lg bg-muted p-3">合成报价 · 12/03 12:00 核对，14:00 到期。12/04 开会，接驳 60 分钟，住宿限额 ¥500/晚。当晚 20:00 或次日 10:00 出发，仅供比较。</p>

    <p v-if="error" role="alert" class="text-[var(--risk)]">{{ error }}</p>
    <p v-if="dirty && data" role="status">条件已修改，下方为上次结果。</p>
    <div v-if="data" ref="results" class="grid min-w-0 gap-3" :class="{ 'opacity-60': dirty }">
      <p>原估算 {{ money(data.baseFen) }} · 目标 {{ money(data.budgetFen) }} · {{ data.budgetFen >= data.baseFen ? '剩余' : '已超' }} {{ money(Math.abs(data.budgetFen - data.baseFen)) }}</p>
      <p v-if="!data.rows.length">原会议日 {{ data.meetingDate }}。请填新会议日期，以确定新增晚数和改签费用。</p>
      <template v-else>
        <p v-if="!fixture" class="leading-6">{{ data.basis === 'snapshot' ? '当前试算快照' : '只读试算' }} · {{ data.meetingDate }} 开会，{{ data.returnDate }} 返程。当前报价最低新增 {{ money(data.minimumDeltaFen!) }}。
          {{ data.maxNightFen === null ? '目标不足以覆盖固定费用。' : '按每晚同价，住宿最多 ' + money(data.maxNightFen) + '/晚。' }}
        </p>
        <strong v-if="!dirty" role="status">{{ recommended }}</strong>
        <p v-if="common.length" class="text-sm leading-6 text-[var(--risk)]">{{ common.join('。') }}。</p>
        <p v-if="!dirty && priority === 'balanced'">按费用、改动项数和可用到达时刻等权比较，先排除各项均无优势的方案。</p>
        <div v-if="data.alternatives.length" class="grid gap-1 border-l-2 border-primary pl-3">
          <p v-for="option in data.alternatives" :key="option.condition">
            只{{ conditions[option.condition] }}可省 {{ money(option.savingFen) }}，{{ option.gapFen ? '仍差 ' + money(option.gapFen) : '可满足目标预算' }}。
          </p>
        </div>
        <p v-if="combination">保留预算需同时{{ combination }}</p>
        <button v-for="r in data.rows" :key="r.id" :aria-pressed="selected === r.id" :disabled="dirty"
          class="grid gap-1 rounded-xl border p-3 text-left aria-pressed:border-primary aria-pressed:bg-muted/40" @click="selected = r.id">
          <span class="flex flex-wrap justify-between gap-1 font-semibold"><span>{{ r.hotel === 'same' ? 'A · 原酒店' : 'B · 协议酒店' }} {{ r.arrivalText }}</span>{{ money(r.totalFen) }}</span>
          <span>{{ status[r.status] }} · {{ r.changes }} 项改动 {{ r.gapFen ? ' · 差 ' + money(r.gapFen) : '' }}</span>
          <span v-if="distinct(r)" class="text-xs text-[var(--risk)]">{{ distinct(r) }}</span>
        </button>
        <div v-if="picked" class="grid gap-2 rounded-lg bg-muted p-3">
          <p>改签 {{ money(picked.feeFen) }} + 住宿 {{ money(picked.nightFen) }} × {{ picked.nights }} 晚 + 杂费 {{ money(picked.extrasFen) }}</p>
          <p v-if="picked.hotel === 'alt'">需更换酒店，核对原订单退订条件。</p>
          <p v-else>保留原酒店，减少一项订单变动。</p>
          <p v-if="picked.relax.length">需调整 {{ picked.relax.length }} 项条件。{{ picked.gapFen ? '目标至少增加 ' + money(picked.gapFen) + '。' : '' }}{{ picked.relax.includes('arrival') ? '最晚抵达需放宽到 ' + picked.arrivalText?.slice(-5) + '。' : '' }}</p>
        </div>
        <p v-if="!fixture" class="text-xs text-muted-foreground">按当前费用基线或手动报价估算。库存与报价有效期未核实，申请仍需核对原方案。</p>
        <UiButton v-if="editable && context && !dirty && data.basis === 'snapshot' && picked && data.frontier.includes(picked.id)"
          @click="emit('preview', picked.id)">预览选中方案申请</UiButton>
        <UiButton v-if="!fixture && editable && context && !dirty && picked && (picked.id === 'A' ? quoteA : quoteB) && !date && !extendDays"
          variant="outline" @click="emit('adjust', { kind: 'hotel_quote', scenario: picked.id === 'A' ? 'A' : 'B', nightFen: picked.nightFen })">将选中报价应用到当前试算</UiButton>
      </template>
    </div>
    <form class="grid grid-cols-2 gap-2 border-t pt-3" @submit.prevent="calculate">
      <label>目标预算（元）<input v-model.trim="budget" inputmode="decimal" :placeholder="fixture ? '样本预算 3000' : '使用批准预算'" /></label>
      <label>优先考虑<select v-model="priority"><option v-for="(label,key) in labels" :key="key" :value="key">{{ label }}</option></select></label>
      <label v-if="!fixture">新会议日期<input v-model="date" type="date" /></label>
      <label v-else>会议结束<input v-model="end" type="time" /></label>
      <label>每日最晚抵达<input v-model="latest" type="time" /></label>
      <label v-if="fixture">最小缓冲（分）<input v-model.number="buffer" type="number" min="0" max="720" /></label>
      <template v-else>
        <label>原酒店每晚（元）<input v-model.trim="quoteA" inputmode="decimal" placeholder="沿用报价" /></label>
        <label>协议酒店每晚（元）<input v-model.trim="quoteB" inputmode="decimal" placeholder="沿用报价" /></label>
      </template>
      <div class="col-span-2 flex flex-wrap gap-x-4">
        <label><input v-model="sameHotel" type="checkbox" />保留原酒店</label>
        <label><input v-model="allowChange" type="checkbox" />允许改签</label>
        <label><input v-model="acceptLate" type="checkbox" />接受晚班</label>
      </div>
      <UiButton class="col-span-2 min-h-11" :disabled="busy">{{ busy ? '正在核对…' : '重新比较' }}</UiButton>
    </form>
  </UiCard>
</template>

<style scoped>
label { display: grid; min-width: 0; gap: .25rem; }
label:has([type=checkbox]) { display: flex; align-items: center; min-height: 44px; }
input:not([type=checkbox]), select { min-width: 0; width: 100%; min-height: 44px; border: 1px solid var(--border); border-radius: .6rem; padding-inline: .5rem; }
</style>
