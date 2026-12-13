<script setup lang="ts">
import { receiptCategoryLabels, receiptEvidenceLabels, receiptKindLabels, reimbursementStatusLabels,
  type ReimbursementAction, type ReimbursementDetail } from '@travelflow/shared/receipt';
import { errorStatus, money, moneyChange } from '~/lib/ui';

definePageMeta({ layout: false });
useHead({ title: '报销稽核' });
const route = useRoute();
const request = useRequestFetch();
const id = computed(() => encodeURIComponent(String(route.params.caseId)));
const { data, error, refresh } = await useAsyncData(() => `finance-case-${id.value}`,
  () => request<ReimbursementDetail>(`/api/finance/cases/${id.value}`));
if (errorStatus(error.value) === 401) await navigateTo({ path: '/auth', query: { next: route.fullPath } });
const { busy, failure, propose, resolve } = useReimbursementActions(refresh);
const panel = ref<'review' | 'evidence' | 'policy'>('review');
const operation = ref<'approve' | 'return' | null>(null);
const reason = ref('');
type Supplement = NonNullable<ReimbursementAction['missingItems']>[number];
const missing = ref<Supplement[]>([]);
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
    ...(kind === 'reimbursement.return' ? { missingItems: missing.value } : {}) });
}

function openOperation(value: 'approve' | 'return') {
  reason.value = '';
  missing.value = [];
  operation.value = value;
}

watch(() => data.value?.status, () => { operation.value = null; reason.value = ''; missing.value = []; });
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

      <UiCard v-if="data" class="p-4">
        <TripReimbursementStepper :status="data.status" />
      </UiCard>

      <div v-if="error" role="alert" class="grid gap-2 rounded-lg border border-border bg-card p-4">
        <p>{{ errorStatus(error) === 404 ? '在授权项目中找不到该报销单。' : '当前无法打开报销单。' }}</p>
        <NuxtLink to="/auth?next=/finance" class="text-sm font-medium text-primary">切换演示账号</NuxtLink>
      </div>

      <template v-else-if="data">
        <nav aria-label="稽核分栏" class="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1 lg:hidden">
          <button v-for="tab in ([['review', '审核结论'], ['evidence', '凭证与时间线'], ['policy', '适用制度']] as const)" :key="tab[0]"
            type="button" :aria-pressed="panel === tab[0]" class="min-h-11 rounded-md px-2 text-sm"
            :class="panel === tab[0] ? 'bg-background font-semibold' : 'text-muted-foreground'" @click="panel = tab[0]">{{ tab[1] }}</button>
        </nav>

        <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,0.85fr)]">
          <div class="min-w-0 lg:block" :class="panel === 'evidence' ? 'block' : 'hidden'">
            <FinanceCaseEvidence :case-id="data.id" :snapshot="data.snapshot" />
          </div>

          <div class="min-w-0 lg:block" :class="panel === 'review' ? 'block' : 'hidden'">
            <UiCard as="section" aria-label="审核结论" class="grid content-start gap-4 p-4 sm:p-5">
              <div class="flex items-center justify-between gap-2">
                <h2 class="font-semibold">审核结论</h2>
                <p class="text-xl font-semibold tabular-nums">{{ money(data.totalFen) }}</p>
              </div>

              <UiComplianceMeter v-if="budget" label="报销总额 vs 行程预算" :actual-fen="data.totalFen" :budget-fen="budget.tripBudgetFen" />

              <dl v-if="budget" class="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border text-sm tabular-nums">
                <div class="bg-muted/30 px-3 py-2.5"><dt class="text-xs text-muted-foreground">行程批准预算</dt><dd class="mt-0.5 font-medium">{{ money(budget.tripBudgetFen) }}</dd></div>
                <div class="bg-muted/30 px-3 py-2.5"><dt class="text-xs text-muted-foreground">项目可用余额</dt><dd class="mt-0.5 font-medium">{{ budget.projectAvailableFen === null ? '待核对' : money(budget.projectAvailableFen) }}</dd></div>
              </dl>

              <ul class="divide-y divide-border text-sm" aria-label="费用核对">
                <li v-for="event in data.snapshot.precheck.events" :key="event.id" :id="'expense-' + event.id" tabindex="-1" class="grid gap-1 py-2.5">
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
                    <textarea v-model="reason" rows="3" maxlength="500" class="min-h-16 rounded-md border border-border bg-background p-2"
                      :required="operation === 'return' || hasRisk" />
                  </label>
                  <fieldset v-if="operation === 'return'" class="grid gap-1 sm:grid-cols-2">
                    <legend class="font-medium">待补件项</legend>
                    <label v-for="item in supplements" :key="item" class="flex min-h-9 items-center gap-2">
                      <input v-model="missing" type="checkbox" :value="item">{{ labels[item] }}
                    </label>
                  </fieldset>
                  <UiButton type="submit" variant="outline" class="min-h-11 justify-self-start"
                    :disabled="busy || (operation === 'return' && !missing.length)">{{ operation === 'return' ? '生成退回确认' : '生成批准确认' }}</UiButton>
                </form>
              </div>
              <UiButton v-else-if="data.canReview" class="min-h-11 justify-self-start" :disabled="busy"
                @click="prepare('reimbursement.claim')">{{ data.status === 'resubmitted' ? '开始复核' : '开始审核' }}</UiButton>
              <p v-if="failure" role="alert" class="text-sm text-[var(--risk)]">{{ failure }}</p>
            </UiCard>
          </div>

          <div class="min-w-0 lg:block" :class="panel === 'policy' ? 'block' : 'hidden'">
            <FinanceCasePolicy :case-id="data.id" :snapshot="data.snapshot" />
          </div>
        </div>
      </template>
    </main>
  </div>
</template>
