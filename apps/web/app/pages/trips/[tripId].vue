<script setup lang="ts">
import { ArrowLeft, ArrowUpRight, CalendarDays, MapPin } from 'lucide-vue-next';
import { reimbursementStatusLabels, type ReceiptPrecheck, type ReimbursementDetail, type ReimbursementStatus } from '@travelflow/shared/receipt';
import type { ReviewCard } from '@travelflow/shared/concierge';
import type { TripOverview } from '@travelflow/shared/trip';
import { money, moneyChange, policyStatusLabel, scrollToWithHeaderOffset, tripDatePhase, tripDates, tripDaysCount } from '~/lib/ui';

definePageMeta({ middleware: 'employee' });
useHead({ title: '行程详情' });
const route = useRoute();
const request = useRequestFetch();
const backLink = computed(() => {
  const query: Record<string, string> = { tab: 'trips' };
  const filter = route.query.filter;
  if (typeof filter === 'string' && ['all', 'in_progress', 'returned', 'approved'].includes(filter)) query.filter = filter;
  return { path: '/profile', query };
});
const tripId = computed(() => encodeURIComponent(String(route.params.tripId)));
const { data, error, refresh } = await useAsyncData(
  () => `trip-overview-${route.params.tripId}`,
  () => request<TripOverview>(`/api/trips/${tripId.value}/overview`),
);
const trip = computed(() => data.value?.trip);
const terms = computed(() => data.value?.terms);
const receiptRevision = ref(0);
const receiptHashes = new Set(['#supplements', '#receipt-upload', '#receipt-upload-section', '#receipt-precheck', '#reimbursement']);
// URL hash is never sent to SSR; initialize deterministically and activate the receipts tab on mount.
const initialSection = typeof route.query.attachment === 'string' ? 'receipts' : 'all';
const sectionFilter = ref<'all' | 'overview' | 'receipts'>(initialSection);
onMounted(() => {
  if (receiptHashes.has(route.hash) && sectionFilter.value === 'all') {
    sectionFilter.value = 'receipts';
    nextTick(() => {
      if (route.hash === '#supplements') {
        const el = document.getElementById('supplements');
        scrollToWithHeaderOffset(el, el);
      } else if (route.hash === '#receipt-upload' || route.hash === '#receipt-upload-section') {
        scrollToWithHeaderOffset(
          document.getElementById('receipt-upload-section') ?? document.getElementById('receipt-upload'),
          document.getElementById('receipt-upload'),
        );
      } else if (route.hash === '#reimbursement') {
        scrollToWithHeaderOffset(document.getElementById('reimbursement'));
      }
    });
  }
});
const initialAttachment = computed(() => typeof route.query.attachment === 'string' ? route.query.attachment : undefined);
const { data: initialPrecheck } = await useAsyncData(
  () => `trip-precheck-${route.params.tripId}`,
  () => request<ReceiptPrecheck>(`/api/trips/${tripId.value}/receipt-precheck`),
);
const { data: initialClaim } = await useAsyncData(
  () => `reimbursement-${route.params.tripId}`,
  () => request<ReimbursementDetail | null>(`/api/trips/${tripId.value}/reimbursements`),
);
const precheckSnapshot = shallowRef<ReceiptPrecheck | null>(initialPrecheck.value ?? null);
const claimStatus = ref<ReimbursementStatus | null>(initialClaim.value?.status ?? null);
const uploadTargetHint = ref('');
const { data: reviewCard, refresh: refreshReview } = await useAsyncData(
  () => `trip-return-review-${route.params.tripId}`,
  () => request<ReviewCard>(`/api/trips/${tripId.value}/return-review`),
);
watch([receiptRevision, claimStatus], () => { void refreshReview(); });

const datePhase = computed(() => trip.value ? tripDatePhase(trip.value.startDate, trip.value.endDate) : null);

watch(() => route.hash, (hash) => {
  if (!hash) return;
  if (receiptHashes.has(hash) && sectionFilter.value === 'overview') {
    sectionFilter.value = 'receipts';
  }
  if (hash === '#receipt-upload' || hash === '#receipt-upload-section') {
    nextTick(() => {
      scrollToWithHeaderOffset(
        document.getElementById('receipt-upload-section') ?? document.getElementById('receipt-upload'),
        document.getElementById('receipt-upload'),
      );
    });
  } else if (hash === '#supplements') {
    nextTick(() => {
      const el = document.getElementById('supplements');
      scrollToWithHeaderOffset(el, el);
    });
  }
}, { immediate: true, flush: 'post' });

async function goToUpload(hint?: string) {
  uploadTargetHint.value = hint || (trip.value && claimStatus.value === 'returned'
    ? `${trip.value.toCity} · 请补传退回要求的材料`
    : trip.value ? `${trip.value.toCity} · 添加补充凭证` : '');
  if (sectionFilter.value === 'overview') {
    sectionFilter.value = 'receipts';
  }
  await nextTick();
  scrollToWithHeaderOffset(
    document.getElementById('receipt-upload-section') ?? document.getElementById('receipt-upload'),
    document.getElementById('receipt-upload'),
  );
}

async function returnToSupplements() {
  if (sectionFilter.value === 'overview') sectionFilter.value = 'receipts';
  await nextTick();
  const el = document.getElementById('supplements');
  scrollToWithHeaderOffset(el, el);
}

const days = computed(() => trip.value ? tripDaysCount(trip.value.startDate, trip.value.endDate) : 0);
const breakdown = computed(() => terms.value ? {
  transportFen: terms.value.transportFen,
  hotelFen: terms.value.hotelFen,
  incidentalsFen: terms.value.incidentalsFen,
} : null);
const tierLabel = computed(() => terms.value?.cityTier === 1 ? '一线城市' : terms.value?.cityTier === 2 ? '二线城市' : '适用城市');

const lifecycleStage = computed<1 | 2 | 3 | 4>(() => {
  if (claimStatus.value) return 4;
  if (precheckSnapshot.value?.attachments.length) return 3;
  if (data.value?.calculations.length || data.value?.changeRequests.length) return 2;
  return 1;
});
const changeLabel = computed(() => {
  const latestReq = data.value?.changeRequests[0];
  if (latestReq) return `${latestReq.title} · ${{ pending: '待审批', approved: '已批', rejected: '拒绝', stale: '失效', expired: '过期' }[latestReq.status]}`;
  if (data.value?.calculations.length) return `已生成 ${data.value.calculations.length} 份试算`;
  return '暂无变更试算';
});
const receiptsLocked = computed(() => ['submitted','resubmitted','in_review'].includes(claimStatus.value ?? ''));
const receiptsLabel = computed(() => {
  if (receiptsLocked.value) return '审核中，暂不能更改';
  return precheckSnapshot.value?.attachments.length
    ? `${precheckSnapshot.value.attachments.length} 份材料 · 已核 ${money(precheckSnapshot.value.totalFen)}`
    : '还没上传凭证';
});
const claimLabel = computed(() => claimStatus.value ? reimbursementStatusLabels[claimStatus.value] : '未创建报销单');
</script>

<template>
  <div class="page-width">
    <UiButton as-child variant="ghost" class="mb-2 -ml-4"><NuxtLink :to="backLink"><ArrowLeft aria-hidden="true" />我的差旅</NuxtLink></UiButton>
    <div class="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-2xl font-bold tracking-tight sm:text-[1.75rem]">
          {{ trip ? `${trip.fromCity} → ${trip.toCity}` : '行程详情' }}
        </h1>
        <p v-if="trip" class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span class="font-medium text-foreground">{{ trip.title }}</span>
          <span>·</span>
          <span class="tabular-nums">{{ tripDates(trip.startDate, trip.endDate) }}</span>
          <span v-if="datePhase" class="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium">{{ datePhase.shortLabel }}</span>
          <span v-if="claimStatus" class="rounded px-1.5 py-0.5 text-[11px] font-semibold"
            :class="claimStatus === 'returned' ? 'bg-[var(--risk-soft)] text-[var(--risk)]' : claimStatus === 'approved' ? 'bg-[var(--success-soft)] text-[var(--success)]' : 'bg-[var(--pending-soft)] text-[var(--pending)]'">
            {{ claimLabel }}
          </span>
        </p>
        <p v-if="trip" class="mt-0.5 text-[11px] text-muted-foreground">
          {{ trip.id }} · {{ tierLabel }} · 第 {{ trip.version }} 版
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <div class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium" role="group" aria-label="行程详情视图筛选">
          <button v-for="tab in ([
            { id: 'all', label: '全流程' },
            { id: 'overview', label: '概览与试算' },
            { id: 'receipts', label: '凭证与报销' },
          ] as const)" :key="tab.id" type="button" class="rounded-md border px-2.5 py-1.5 transition-colors focus-visible:border-ring focus-visible:outline-none"
            :class="sectionFilter === tab.id ? 'border-border bg-background text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
            @click="sectionFilter = tab.id">{{ tab.label }}</button>
        </div>
        <UiButton v-if="trip" as-child variant="outline">
          <NuxtLink :to="{ path: '/trips', query: { trip: trip.id } }">问这趟行程</NuxtLink>
        </UiButton>
      </div>
    </div>

    <div v-if="error" role="alert" class="flex items-center gap-3 text-sm">
      行程不存在或当前账号无法查看。
      <UiButton variant="outline" @click="refresh()">重试</UiButton>
    </div>

    <div v-else-if="data && trip" class="grid gap-5">
      <ConciergeReviewCard v-if="reviewCard && reviewCard.reason !== 'before_due'" :card="reviewCard" />
      <TripLifecycleStrip :budget-label="`批准 ${money(trip.budgetFen)}`" :change-label="changeLabel"
        :receipts-label="receiptsLabel" :claim-label="claimLabel" :active-stage="lifecycleStage" />

      <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:gap-6">
        <div class="grid gap-5">
          <template v-if="sectionFilter !== 'receipts'">
            <TripSummary :trip="trip" :breakdown="breakdown" />

            <UiCard v-if="terms" as="section" aria-labelledby="schedule-heading" class="overflow-hidden">
              <div class="border-b border-border bg-muted/40 px-5 py-3">
                <h2 id="schedule-heading" class="text-sm font-semibold">行程日程节点</h2>
              </div>
              <ol class="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <li class="px-5 py-4">
                  <p class="text-xs text-muted-foreground">出发日</p>
                  <p class="mt-1 flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                    <MapPin class="size-3.5 text-muted-foreground" aria-hidden="true" />{{ trip.startDate }}
                  </p>
                  <p class="mt-0.5 text-xs text-muted-foreground">{{ trip.fromCity }} → {{ trip.toCity }}</p>
                </li>
                <li class="px-5 py-4">
                  <p class="text-xs text-muted-foreground">关键会议日</p>
                  <p class="mt-1 flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                    <CalendarDays class="size-3.5 text-primary" aria-hidden="true" />{{ terms.meetingDate }}
                  </p>
                  <p class="mt-0.5 text-xs text-muted-foreground">共 {{ days }} 天 {{ Math.max(days - 1, 0) }} 晚</p>
                </li>
                <li class="px-5 py-4">
                  <p class="text-xs text-muted-foreground">原定返程</p>
                  <p class="mt-1 text-sm font-semibold tabular-nums">{{ terms.returnDate }}</p>
                  <p class="mt-0.5 text-xs text-muted-foreground">{{ tripDates(trip.startDate, trip.endDate) }}</p>
                </li>
              </ol>
            </UiCard>

            <UiCard v-if="terms" as="section" aria-labelledby="ledger-heading" class="overflow-hidden">
              <div class="flex items-center justify-between border-b border-border bg-muted/40 px-5 py-3">
                <h2 id="ledger-heading" class="text-sm font-semibold">费用基准与预算池明细</h2>
                <span class="text-xs text-muted-foreground tabular-nums">项目月度可用 {{ money(terms.projectAvailableFen) }}</span>
              </div>
              <div class="overflow-x-auto">
                <table class="w-full text-left text-sm">
                  <thead class="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th class="px-5 py-2.5 font-medium" scope="col">费用类目</th>
                      <th class="px-5 py-2.5 font-medium" scope="col">变更参考口径</th>
                      <th class="px-5 py-2.5 text-right font-medium" scope="col">当前基准</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-border tabular-nums">
                    <tr>
                      <th class="px-5 py-3 font-medium" scope="row">往返交通</th>
                      <td class="px-5 py-3 text-xs text-muted-foreground">改签参考费 {{ money(terms.changeFeeFen) }}/次</td>
                      <td class="px-5 py-3 text-right font-medium">{{ money(terms.transportFen) }}</td>
                    </tr>
                    <tr>
                      <th class="px-5 py-3 font-medium" scope="row">酒店住宿</th>
                      <td class="px-5 py-3 text-xs text-muted-foreground">原酒店 {{ money(terms.standardNightFen) }}/晚 · 协议 {{ money(terms.agreementNightFen) }}/晚</td>
                      <td class="px-5 py-3 text-right font-medium">{{ money(terms.hotelFen) }}</td>
                    </tr>
                    <tr>
                      <th class="px-5 py-3 font-medium" scope="row">市内与杂费</th>
                      <td class="px-5 py-3 text-xs text-muted-foreground">延期按 {{ money(terms.extraIncidentalsDayFen) }}/日估算</td>
                      <td class="px-5 py-3 text-right font-medium">{{ money(terms.incidentalsFen) }}</td>
                    </tr>
                    <tr class="bg-muted/30">
                      <th class="px-5 py-3 font-semibold" scope="row">合计 / 批准预算</th>
                      <td class="px-5 py-3 text-xs text-muted-foreground">正式行程保持原值，变更审批通过后更新</td>
                      <td class="px-5 py-3 text-right font-semibold">{{ money(trip.estimatedFen) }} / {{ money(trip.budgetFen) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </UiCard>

            <UiCard as="section" aria-labelledby="calc-history-heading" class="overflow-hidden">
              <div class="flex items-center justify-between border-b border-border bg-muted/40 px-5 py-3">
                <h2 id="calc-history-heading" class="text-sm font-semibold">变更试算记录</h2>
                <NuxtLink :to="{ path: '/trips', query: { trip: trip.id } }" class="text-xs font-medium text-primary hover:underline">发起新试算</NuxtLink>
              </div>
              <ul v-if="data.calculations.length" class="divide-y divide-border">
                <li v-for="item in data.calculations" :key="item.calculationId" class="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm">
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <span class="font-semibold">{{ item.title }}</span>
                      <span class="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{{ policyStatusLabel(item.policyStatus) }}</span>
                      <span v-if="item.excessFen > 0" class="text-xs font-medium text-[var(--risk)]">超预算 {{ money(item.excessFen) }}</span>
                    </div>
                    <p class="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      返程 {{ item.returnDate }} · 总额 {{ money(item.totalFen) }}（较原方案 {{ moneyChange(item.deltaFen) }}）
                    </p>
                  </div>
                  <div class="flex items-center gap-2">
                    <TripCalculation :run-id="item.runId" :calculation-id="item.calculationId" label="试算明细" />
                    <UiButton as-child variant="outline" class="h-9 min-h-9 px-3 text-xs">
                      <NuxtLink :to="{ path: '/trips', query: { session: item.sessionId, branch: item.branchId, run: item.runId } }">
                        打开会话<ArrowUpRight class="size-3.5" aria-hidden="true" />
                      </NuxtLink>
                    </UiButton>
                  </div>
                </li>
              </ul>
              <div v-else class="px-5 py-4 text-sm text-muted-foreground">
                暂无变更试算记录，可在差旅助手中描述改期或延期需求生成 A/B 对比。
              </div>
            </UiCard>
          </template>

          <template v-if="sectionFilter !== 'overview'">
            <TripAttachments :locked="receiptsLocked" :trip-id="trip.id" :target-hint="uploadTargetHint"
              :show-return-to-supplements="claimStatus === 'returned'" @changed="receiptRevision++" @return-to-supplements="returnToSupplements" />
            <TripReceiptPrecheck id="receipt-precheck" :locked="receiptsLocked" :trip-id="trip.id" :revision="receiptRevision" :initial-attachment="initialAttachment"
              @loaded="precheckSnapshot = $event" @go-upload="goToUpload()" />
          </template>
        </div>

        <aside class="grid gap-4 lg:sticky lg:top-[5.25rem]">
          <ConciergeFollowUpPanel v-if="reviewCard" :trip-id="trip.id" :trip-version="trip.version" :end-date="trip.endDate" :review="reviewCard" @changed="refreshReview()" />
          <TripReimbursement v-if="sectionFilter !== 'overview'" :trip-id="trip.id" :precheck="precheckSnapshot"
            @status="claimStatus = $event" @go-upload="goToUpload()" />
          <TripPrintCoverSheet v-if="precheckSnapshot" :case-id="trip.id" :trip-id="trip.id" :trip-title="trip.title" :precheck="precheckSnapshot" />

          <UiCard as="section" aria-label="外部动态与提醒" class="grid gap-3 p-4">
            <h2 class="text-sm font-semibold">外部动态与提醒</h2>
            <ToolsTripUpdates :trip="trip" compact />
          </UiCard>

          <UiCard v-if="data.changeRequests.length" as="section" aria-labelledby="change-requests-heading" class="overflow-hidden">
            <h2 id="change-requests-heading" class="border-b border-border bg-muted/40 px-4 py-3 text-sm font-semibold">行程变更申请</h2>
            <ul class="divide-y divide-border text-sm">
              <li v-for="item in data.changeRequests" :id="'change-' + item.id" :key="item.id" class="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div>
                  <p class="font-medium">{{ item.title }}</p>
                  <p class="text-xs text-muted-foreground tabular-nums">返程 {{ item.returnDate }} · {{ money(item.totalFen) }}</p>
                </div>
                <span class="rounded bg-muted px-2 py-1 text-xs">
                  {{ { pending: '待财务批准', approved: '已批准', rejected: '已拒绝', stale: '已失效', expired: '已过期' }[item.status] }}
                </span>
              </li>
            </ul>
          </UiCard>

          <UiCard as="section" aria-labelledby="trip-allowances-heading" class="overflow-hidden">
            <div class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-3">
              <h2 id="trip-allowances-heading" class="text-sm font-semibold">适用差旅标准</h2>
              <span class="text-xs text-muted-foreground">{{ tierLabel }}</span>
            </div>
            <ul class="divide-y divide-border text-sm">
              <li v-for="item in data.allowances" :key="item.id" class="flex items-center justify-between gap-2 px-4 py-2.5">
                <div class="min-w-0">
                  <p class="font-medium">{{ item.label }}</p>
                  <p class="truncate text-xs text-muted-foreground">{{ item.basis }}</p>
                </div>
                <NuxtLink :to="{ path: '/policies', query: { version: item.source.versionId, anchor: item.source.anchorId } }"
                  class="shrink-0 font-semibold text-primary tabular-nums hover:underline">
                  {{ item.limitText }}
                </NuxtLink>
              </li>
            </ul>
          </UiCard>

          <UiCard as="section" aria-labelledby="trip-sessions-heading" class="overflow-hidden">
            <div class="border-b border-border bg-muted/40 px-4 py-3">
              <h2 id="trip-sessions-heading" class="text-sm font-semibold">关联差旅会话</h2>
            </div>
            <ul v-if="data.sessions.length" class="divide-y divide-border text-sm">
              <li v-for="session in data.sessions" :key="session.id">
                <NuxtLink :to="{ path: '/trips', query: { session: session.id, branch: session.branchId, ...(session.latestRunId ? { run: session.latestRunId } : {}) } }"
                  class="flex min-h-10 items-center justify-between gap-2 px-4 py-2.5 hover:bg-muted/50">
                  <span class="truncate">{{ session.title }}</span>
                  <ArrowUpRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                </NuxtLink>
              </li>
            </ul>
            <p v-else class="px-4 py-3 text-xs text-muted-foreground">暂无关联会话</p>
          </UiCard>
        </aside>
      </div>
    </div>
  </div>
</template>
