<script setup lang="ts">
import type { routeInput } from '@travelflow/shared/assistant';
import type { DemoTrip, RunSnapshot } from '@travelflow/shared/protocol';
import type { TripOverview, TripSteering } from '@travelflow/shared/trip';
import { receiptKindLabels, reimbursementStatusLabels, type ReimbursementDetail } from '@travelflow/shared/receipt';
import { money } from '~/lib/ui';

const props = defineProps<{ request: { question: string; kind: ReturnType<typeof routeInput>; trip?: string };
  editable?: boolean; trips: DemoTrip[]; level?: string; run: RunSnapshot | null }>();
defineEmits<{ preview: [id: string]; close: []; adjust: [intent: TripSteering['intent']] }>();
const { question, kind } = props.request;
const selected = ref(props.request.trip);
const path = computed(() => '/trips/' + encodeURIComponent(selected.value ?? ''));
const guidance = kind === 'upload' || kind === 'help';
const result = ref('');
const loading = ref(false);
const failure = ref(false);
const stamp = ref('');
const refresh = ref(0);
const statuses = { pending: '待财务批准', approved: '已批准', rejected: '已拒绝', expired: '已过期', stale: '已失效' };

watch([selected, refresh], async ([id], _, cleanup) => {
  if (!id || guidance || kind === 'decision' || kind === 'stay') return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const options = { signal: controller.signal, retry: 0 };
  loading.value = true;
  failure.value = false;
  const start = performance.now();
  try {
    let text = '';
    if (kind === 'claim') {
      const claim = await $fetch<ReimbursementDetail | null>('/api' + path.value + '/reimbursements', options);
      text = claim ? [reimbursementStatusLabels[claim.status], claim.returnReason,
        ...claim.missingItems.map(k => receiptKindLabels[k as keyof typeof receiptKindLabels] ?? k)].filter(Boolean).join(' · ') : '本行程暂无报销单';
    } else {
      const { trip, terms, changeRequests } = await $fetch<TripOverview>('/api' + path.value + '/overview', options);
      const pool = terms ? money(terms.projectAvailableFen) : '暂不可用';
      if (kind === 'trip') text = trip.fromCity + ' → ' + trip.toCity + ' · ' + trip.startDate + ' 至 ' + trip.endDate;
      else if (kind === 'approval') {
        const change = changeRequests[0];
        text = props.run?.approvals.some(a => a.status === 'pending' && a.requiredCapability === 'trip.change.submit')
          ? '当前方案待本人确认' : change ? change.title + ' · ' + statuses[change.status] : '本行程暂无变更申请';
      } else if (kind === 'pool') text = '项目月度可用余额 ' + pool;
      else {
        const remaining = trip.budgetFen - trip.estimatedFen;
        text = (remaining >= 0 ? '行程剩余预算 ' : '行程超预算 ') + money(Math.abs(remaining))
          + '。批准 ' + money(trip.budgetFen) + '，预计 ' + money(trip.estimatedFen) + '。项目可用余额 ' + pool;
        if (terms && question.includes('预订')) text += '。交通 ' + money(terms.transportFen) + '，住宿 ' + money(terms.hotelFen) + '，杂费 ' + money(terms.incidentalsFen);
      }
    }
    if (!controller.signal.aborted) {
      performance.clearMeasures('travelflow.lookup');
      performance.measure('travelflow.lookup', { start, detail: { intent: kind,
        tool: kind === 'claim' ? 'reimbursements' : 'overview', modelCalls: 0 } });
      result.value = text;
      stamp.value = new Date().toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai' }) + ' · ' + Math.round(performance.now() - start) + ' ms';
    }
  } catch { if (!controller.signal.aborted) failure.value = true; }
  finally { if (!controller.signal.aborted) loading.value = false; }
}, { immediate: true });
</script>

<template>
  <section class="agent-message-width grid grid-cols-1 gap-3 py-4 text-sm" aria-label="只读查询">
    <div class="flex items-center justify-between gap-2"><strong>{{ question }}</strong>
      <UiButton variant="ghost" @click="$emit('close')">收起</UiButton>
    </div>
    <p v-if="guidance">{{ kind === 'upload' ? '打开行程详情，在凭证区选择文件，点击上传凭证并核对识别结果。' : '在行程详情核对凭证和预检结果，创建报销草稿，再确认提交。' }}</p>
    <AgentClarification v-if="kind === 'change'" :fields="['trip']" :trips="trips" message="请选择行程" />
    <NuxtLink v-else-if="guidance" class="text-primary" :to="selected ? path + '#receipt-upload' : '/trips'">前往{{ selected ? '行程凭证' : '我的差旅' }} →</NuxtLink>
    <PolicyStay v-else-if="kind === 'stay' && !trips.length" :question="question" :level="level" />
    <template v-else-if="!selected">
      <p>{{ trips.length ? '请选择要核对的行程' : '暂无可查询的行程' }}</p>
      <UiButton v-for="trip in trips" :key="trip.id" variant="outline" @click="selected = trip.id">{{ trip.title }} · {{ trip.startDate }}</UiButton>
    </template>
    <PolicyStay v-else-if="kind === 'stay'" :question="question" :trip="trips.find(t => t.id === selected)" :level="level" />
    <TripDecision v-else-if="kind === 'decision'" :trip-id="selected" :run="run" :question="question" :editable="editable" @preview="$emit('preview', $event)" @adjust="$emit('adjust', $event)" />
    <template v-else>
      <p role="status" class="whitespace-pre-line leading-6 tabular-nums">{{ loading ? '正在读取…' : failure ? '暂时无法读取' : result }}</p>
      <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <NuxtLink class="text-primary" :to="path">{{ selected }} · {{ kind === 'claim' ? '报销单' : '行程概览' }}</NuxtLink>
        {{ stamp }} · 只读查询
        <UiButton variant="ghost" :disabled="loading" @click="refresh++">刷新</UiButton>
      </div>
    </template>
  </section>
</template>
