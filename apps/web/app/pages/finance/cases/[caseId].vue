<script setup lang="ts">
import {
  auditRiskSignalLabels,
  receiptCategoryLabels,
  receiptEvidenceLabels,
  receiptKindLabels,
  reimbursementStatusLabels,
  returnReasonCodes,
  returnReasonLabels,
  type AiAuditBriefPoint,
  type ItemAnnotation,
  type ReimbursementAction,
  type ReimbursementDetail,
  type ReturnReasonCode,
} from '@travelflow/shared/receipt';
import { errorStatus, money, moneyChange } from '~/lib/ui';
import { CheckboxGroupRoot, CheckboxRoot, CheckboxIndicator } from 'reka-ui';
import { Check } from 'lucide-vue-next';

definePageMeta({ layout: false });
useHead({ title: '报销稽核' });
const route = useRoute();
const request = useRequestFetch();
const id = computed(() => encodeURIComponent(String(route.params.caseId)));
const { data: me } = await useAsyncData('finance-case-me', () => request<{ tenantId: string; actorId: string }>('/api/me'));
const { data, error, refresh } = await useAsyncData(() => `finance-case-${id.value}`,
  () => request<ReimbursementDetail>(`/api/finance/cases/${id.value}`));
if (errorStatus(error.value) === 401) await navigateTo({ path: '/auth', query: { next: route.fullPath } });
const { busy, verifying, failure, notice, hasUnconfirmed, checkPending, verify, clearNotice, propose, resolve } = useReimbursementActions(refresh, {
  scope: () => me.value,
  resourceId: () => data.value?.id,
});
watch(data, (value) => {
  if (!value) return;
  checkPending('action.create', value.id, Boolean(value.pendingAction) || value.status === 'approved', reimbursementStatusLabels[value.status]);
}, { immediate: true });
const panel = ref<'review' | 'evidence' | 'policy'>('review');
const financeGrid = useTemplateRef('financeGrid');
const marks = ref([32, 72]);
const sizes = computed(() => `minmax(0, ${marks.value[0]}fr) minmax(0, ${marks.value[1]! - marks.value[0]!}fr) minmax(0, ${100 - marks.value[1]!}fr)`);
function resizeColumn(index: number, delta: number) {
  const el = financeGrid.value;
  if (!el) return;
  const limits = index === 0 ? [21, marks.value[1]! - 28] : [marks.value[0]! + 28, 82];
  marks.value[index] = Math.round(Math.max(limits[0]!, Math.min(limits[1]!, marks.value[index]! + delta * 100 / el.clientWidth)) * 10) / 10;
}
const operation = ref<'approve' | 'return' | null>(null);
const reason = ref('');
type Supplement = NonNullable<ReimbursementAction['missingItems']>[number];
const missing = ref<Supplement[]>([]);
const annotationTarget = ref('');
const annotationCode = ref<ReturnReasonCode>('MISSING_ITINERARY');
const annotationNote = ref('');
const itemAnnotations = ref<ItemAnnotation[]>([]);
const highlightedId = ref('');

function addAnnotation() {
  if (!annotationTarget.value) return;
  const [targetType, targetId] = annotationTarget.value.split(':') as ['event' | 'attachment', string];
  if (!targetId) return;
  itemAnnotations.value = [
    ...itemAnnotations.value,
    { targetType, targetId, reasonCode: annotationCode.value, ...(annotationNote.value.trim() ? { note: annotationNote.value.trim() } : {}) },
  ];
  annotationNote.value = '';
}

function jumpToBriefAnchor(point: AiAuditBriefPoint) {
  highlightedId.value = point.anchorId;
  if (point.anchorType === 'attachment' || point.anchorType === 'risk') panel.value = 'evidence';
  else if (point.anchorType === 'policy') panel.value = 'policy';
  else panel.value = 'review';
  nextTick(() => {
    document.getElementById(`expense-${point.anchorId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}
const labels = { ...receiptKindLabels, other: '其他材料' };
const supplements = ['flight_itinerary', 'hotel_invoice', 'flight_order', 'rail_ticket', 'taxi_receipt', 'meal_receipt', 'payment', 'other'] as const;
const actionLabel: Record<string, string> = { 'reimbursement.claim': '确认开始审核', 'reimbursement.return': '确认退回补件',
  'reimbursement.approve': '确认批准报销' };
const previous = computed(() => data.value?.previousSnapshot);
const added = computed(() => {
  if (!data.value || !previous.value) return [];
  const seen = new Map(previous.value.precheck.attachments.map(({ id, attempt }) => [id, attempt]));
  return data.value.snapshot.precheck.attachments.filter(({ id, attempt }) => seen.get(id) !== attempt ||
    JSON.stringify(previous.value?.precheck.corrections?.[id]) !== JSON.stringify(data.value?.snapshot.precheck.corrections?.[id]));
});
const budget = computed(() => data.value?.snapshot.precheck.budget);
const hasRisk = computed(() => Boolean(data.value?.snapshot.precheck.warnings.length));

async function prepare(kind: ReimbursementAction['kind']) {
  const item = data.value;
  if (!item || busy.value) return;
  await propose({ kind, caseId: item.id, expectedVersion: item.version,
    ...(reason.value.trim() ? { reason: reason.value.trim() } : {}),
    ...(kind === 'reimbursement.return' ? { missingItems: missing.value, ...(itemAnnotations.value.length ? { itemAnnotations: itemAnnotations.value } : {}) } : {}) });
}

function openOperation(value: 'approve' | 'return') {
  reason.value = '';
  missing.value = [];
  itemAnnotations.value = [];
  operation.value = value;
}

watch(() => data.value?.status, () => { operation.value = null; reason.value = ''; missing.value = []; itemAnnotations.value = []; });
</script>

<template>
  <div class="min-h-dvh bg-muted/40">
    <main class="mx-auto grid w-full max-w-[1480px] gap-4 px-4 py-7 sm:px-8">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <NuxtLink to="/finance" class="inline-flex min-h-11 items-center text-sm font-medium text-primary">返回财务队列</NuxtLink>
          <h1 class="text-2xl font-bold tracking-tight">报销稽核</h1>
          <p v-if="data" class="mt-1 text-sm text-muted-foreground">{{ data.tripTitle }} · {{ data.tripId }} · 快照 {{ data.snapshot.number }}</p>
        </div>
        <span v-if="data" class="rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium">{{ reimbursementStatusLabels[data.status] }}</span>
      </header>

      <UiCard v-if="data" class="grid gap-3 p-4">
        <TripLogisticsProgressBar :status="data.status" />
        <TripPrintCoverSheet :case-id="data.id" :trip-id="data.tripId" :trip-title="data.tripTitle" :precheck="data.snapshot.precheck" />
      </UiCard>

      <div v-if="error" role="alert" class="grid gap-2 rounded-lg border border-border bg-card p-4">
        <p>{{ errorStatus(error) === 404 ? '在授权项目中找不到该报销单。' : '当前无法打开报销单。' }}</p>
        <NuxtLink to="/auth?next=/finance" class="text-sm font-medium text-primary">切换演示账号</NuxtLink>
      </div>

      <template v-else-if="data">
        <nav aria-label="稽核分栏" class="grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted/50 p-1 lg:hidden">
          <UiButton v-for="tab in ([['review', '审核结论'], ['evidence', '凭证与时间线'], ['policy', '适用制度']] as const)" :key="tab[0]" variant="ghost"
            type="button" :aria-pressed="panel === tab[0]" class="min-h-11 rounded-md border px-2 text-xs focus-visible:border-ring focus-visible:outline-none sm:text-sm"
            :class="panel === tab[0] ? 'border-border bg-background font-semibold text-foreground' : 'border-transparent text-muted-foreground'" @click="panel = tab[0]">{{ tab[1] }}</UiButton>
        </nav>

        <div ref="financeGrid" data-slot="resizable-panel-group" class="relative grid items-start gap-4 lg:grid-cols-(--finance-columns)" :style="{ '--finance-columns': sizes }">
          <div class="min-w-0 lg:block" :class="panel === 'evidence' ? 'block' : 'hidden'">
            <FinanceCaseEvidence :case-id="data.id" :snapshot="data.snapshot" />
          </div>

          <div class="min-w-0 lg:block" :class="panel === 'review' ? 'block' : 'hidden'">
            <UiCard as="section" aria-label="审核结论" class="grid content-start gap-4 p-4 sm:p-5">
              <FinanceAiAuditBrief v-if="data.aiBrief" :brief="data.aiBrief" @jump="jumpToBriefAnchor" />
              <div v-if="data.randomAuditHold" role="status" class="rounded-lg border border-[var(--pending)]/40 bg-[var(--pending-soft)] px-3 py-2 text-xs text-[var(--pending)]">
                <strong>随机抽检锁定（RANDOM_AUDIT_HOLD）</strong> · 审计种子 <code class="font-mono">{{ data.samplingSeed }}</code>，请完成人工复核后批准。
              </div>
              <div class="flex items-center justify-between gap-2">
                <h2 class="font-semibold">审核结论</h2>
                <p class="text-xl font-semibold tabular-nums">{{ money(data.totalFen) }}</p>
              </div>
              <TripSettlementSplitBar v-if="data.settlement" :settlement="data.settlement" />
              <ul v-if="data.riskSignals?.length" aria-label="异常风控信号" class="grid gap-1 rounded-lg border border-[var(--risk)]/30 bg-[var(--risk-soft)]/70 p-3 text-xs text-[var(--risk)]">
                <li v-for="sig in data.riskSignals" :key="sig.code">
                  <strong>{{ auditRiskSignalLabels[sig.code] }}</strong> · {{ sig.message }}
                </li>
              </ul>

              <UiComplianceMeter v-if="budget" label="报销总额 vs 行程预算" :actual-fen="data.totalFen" :budget-fen="budget.tripBudgetFen" />

              <dl v-if="budget" class="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border text-sm tabular-nums">
                <div class="bg-muted/30 px-3 py-2.5"><dt class="text-xs text-muted-foreground">行程批准预算</dt><dd class="mt-0.5 font-medium">{{ money(budget.tripBudgetFen) }}</dd></div>
                <div class="bg-muted/30 px-3 py-2.5"><dt class="text-xs text-muted-foreground">项目可用余额</dt><dd class="mt-0.5 font-medium">{{ budget.projectAvailableFen === null ? '待核对' : money(budget.projectAvailableFen) }}</dd></div>
              </dl>

              <ul class="divide-y divide-border text-sm" aria-label="费用核对">
                <li v-for="event in data.snapshot.precheck.events" :key="event.id" :id="'expense-' + event.id" tabindex="-1"
                  class="grid gap-1 rounded-md border px-2 py-2.5 transition-colors" :class="highlightedId === event.id ? 'border-primary bg-[var(--coral-soft)]' : 'border-transparent'">
                  <div class="flex justify-between gap-2">
                    <span class="font-medium">{{ receiptCategoryLabels[event.category] }}</span>
                    <span class="font-semibold tabular-nums">{{ money(event.eligibleFen) }}</span>
                  </div>
                  <p v-if="event.missing.length || event.conflicts.length" class="text-xs text-[var(--risk)]">
                    {{ [...event.missing, ...event.conflicts].map((code) => receiptEvidenceLabels[code] ?? code).join(' · ') }}
                  </p>
                </li>
                <li v-for="item in data.snapshot.precheck.unlinked" :key="item.attachmentId" class="py-2.5 text-xs text-muted-foreground">
                  未入账凭证 {{ item.amountFen === null ? '金额待核对' : money(item.amountFen) }}
                </li>
              </ul>

              <ul v-if="hasRisk" class="grid gap-1 rounded-lg border border-[var(--risk)]/25 bg-[#fef2f2]/60 p-3 text-sm text-[var(--risk)]" aria-label="预检风险">
                <li v-for="risk in data.snapshot.precheck.warnings" :key="`${risk.code}:${risk.eventId ?? ''}`">
                  {{ receiptEvidenceLabels[risk.code] ?? risk.code }}{{ risk.amountFen ? ` · ${money(risk.amountFen)}` : '' }}
                </li>
              </ul>

              <TripReconciliation :ledger="data.snapshot.precheck" finance />
              <div v-if="data.returnReason" class="grid gap-1 rounded-lg border border-border bg-muted/30 p-3 text-sm">
                <p class="font-medium">上次退回理由</p><p class="break-words">{{ data.returnReason }}</p>
              </div>

              <TripSupplementChecks finance :approved="data.status === 'approved'" :checks="data.supplementChecks" :ledger="data.snapshot.precheck" />
              <div v-if="previous" class="grid gap-1 rounded-lg border border-primary/30 bg-[var(--coral-soft)]/50 p-3 text-sm" aria-label="补件差异">
                <h3 class="font-semibold text-primary">补件差异</h3>
                <p class="tabular-nums">快照 {{ previous.number }} → {{ data.snapshot.number }} · 金额 {{ moneyChange(data.totalFen - previous.precheck.totalFen) }}</p>
                <p class="text-xs break-all">上次材料 · {{ previous.precheck.attachments.map(a => a.name).join('、') }}</p>
                <p v-if="added.length" class="text-xs">本次新增、重识别或订正</p>
                <ul v-if="added.length" class="list-disc pl-5 text-xs">
                  <li v-for="item in added" :key="item.id" class="break-all">{{ item.name }}</li>
                </ul>
              </div>

              <div v-if="data.pendingAction" class="grid gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
                <p>{{ data.pendingAction.summary }}</p>
                <div class="flex flex-wrap gap-2">
                  <UiButton class="min-h-11" :disabled="busy" @click="resolve(data.pendingAction!, 'approve')">
                    {{ actionLabel[data.pendingAction.requiredCapability] ?? '确认操作' }}
                  </UiButton>
                  <UiButton variant="outline" class="min-h-11" :disabled="busy" @click="resolve(data.pendingAction!, 'reject')">取消确认</UiButton>
                </div>
              </div>
              <div v-else-if="data.canReview && data.status === 'in_review'" class="grid gap-3">
                <div class="flex flex-wrap gap-2">
                  <UiButton variant="outline" class="min-h-11" :disabled="busy" @click="openOperation('return')">退回补件</UiButton>
                  <UiButton class="min-h-11" :disabled="busy" @click="openOperation('approve')">批准报销</UiButton>
                </div>
                <form v-if="operation" class="grid gap-3 rounded-lg border border-border p-3 text-sm"
                  @submit.prevent="prepare(operation === 'return' ? 'reimbursement.return' : 'reimbursement.approve')">
                  <label class="grid gap-1">{{ operation === 'return' ? '退回理由' : '审核说明' }}
                    <UiTextarea v-model="reason" rows="3" maxlength="500" class="min-h-16"
                      :required="operation === 'return' || hasRisk" />
                  </label>
                  <fieldset v-if="operation === 'return'" class="grid gap-2">
                    <legend class="font-medium">待补件项</legend>
                    <CheckboxGroupRoot v-model="missing" class="grid gap-1 sm:grid-cols-2">
                      <label v-for="item in supplements" :key="item" class="flex min-h-11 items-center gap-2">
                        <CheckboxRoot :value="item" class="grid size-5 shrink-0 place-items-center rounded border border-border outline-none focus-visible:border-ring data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-white">
                          <CheckboxIndicator><Check class="size-4" aria-hidden="true" /></CheckboxIndicator>
                        </CheckboxRoot>{{ labels[item] }}
                      </label>
                    </CheckboxGroupRoot>
                    <div class="grid gap-2 rounded-lg border border-border bg-muted/25 p-2.5 text-xs">
                      <p class="font-medium text-foreground">结构化问题批注（可选，锚定到员工补件页）</p>
                      <div class="grid gap-2 sm:grid-cols-2">
                        <UiChoice v-model="annotationTarget" label="目标项" :options="[
                          { value: '', label: '选择费用或凭证' },
                          ...data.snapshot.precheck.events.map(e => ({ value: `event:${e.id}`, label: `费用 · ${receiptCategoryLabels[e.category]}` })),
                          ...data.snapshot.precheck.attachments.map(a => ({ value: `attachment:${a.id}`, label: `凭证 · ${a.name}` })),
                        ]" />
                        <UiChoice v-model="annotationCode" label="原因码" :options="returnReasonCodes.map(code => ({ value: code, label: returnReasonLabels[code] }))" />
                      </div>
                      <div class="flex gap-2">
                        <UiInput v-model="annotationNote" placeholder="补充说明（可选）" class="flex-1" />
                        <UiButton type="button" size="sm" variant="outline" :disabled="!annotationTarget" @click="addAnnotation">添加批注</UiButton>
                      </div>
                      <ul v-if="itemAnnotations.length" class="grid gap-1">
                        <li v-for="(ann, i) in itemAnnotations" :key="i" class="flex items-center justify-between rounded bg-background px-2 py-1 text-[var(--risk)]">
                          <span>{{ returnReasonLabels[ann.reasonCode] }}{{ ann.note ? ` · ${ann.note}` : '' }}</span>
                          <button type="button" class="text-muted-foreground hover:text-foreground" @click="itemAnnotations.splice(i, 1)">移除</button>
                        </li>
                      </ul>
                    </div>
                  </fieldset>
                  <UiButton type="submit" variant="outline" class="min-h-11 justify-self-start"
                    :disabled="busy || (operation === 'return' && !missing.length && !itemAnnotations.length)">{{ operation === 'return' ? '生成退回确认' : '生成批准确认' }}</UiButton>
                </form>
              </div>
              <UiButton v-else-if="data.canReview" class="min-h-11 justify-self-start" :disabled="busy"
                @click="prepare('reimbursement.claim')">{{ data.status === 'resubmitted' ? '开始复核' : '开始审核' }}</UiButton>
              <div v-if="notice" role="status" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
                <span>{{ notice }}</span>
                <div class="flex flex-wrap gap-1.5">
                  <UiButton v-if="hasUnconfirmed" size="sm" variant="outline" :disabled="verifying" @click="verify">重新核实</UiButton>
                  <UiButton size="sm" variant="ghost" @click="clearNotice">知道了</UiButton>
                </div>
              </div>
              <p v-if="failure" role="alert" class="text-sm text-[var(--risk)]">{{ failure }}</p>
            </UiCard>
          </div>

          <div class="min-w-0 lg:block" :class="panel === 'policy' ? 'block' : 'hidden'">
            <FinanceCasePolicy :case-id="data.id" :snapshot="data.snapshot" />
          </div>
          <UiResizeHandle v-for="(mark, index) in marks" :key="index" class="hidden lg:block" :style="{ left: mark + '%' }"
            :label="'调整稽核第 ' + (index + 1) + ' 栏'" :value="mark" @resize="resizeColumn(index, $event)" @reset="marks = [32,72]" />
        </div>
      </template>
    </main>
  </div>
</template>
