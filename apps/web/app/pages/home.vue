<script setup lang="ts">
import { ArrowRight, BookOpen, Camera, CircleCheck, Clock, Grid2x2, Luggage, QrCode, ShieldCheck, SlidersHorizontal, Wallet } from 'lucide-vue-next';
import type { PolicySimulationResult } from '@travelflow/shared/policy';
import type { ReviewCard } from '@travelflow/shared/concierge';
import type { HomeOverview, Identity } from '@travelflow/shared/protocol';
import { claimStatusLabel, money, runStatusLabel, shortDate, todayShanghai, tripDatePhase, tripDates, tripDaysCount } from '~/lib/ui';

definePageMeta({ middleware: 'employee' });
useHead({ title: '首页' });
const identity = useState<Identity | null>('identity');
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData('employee-home', () => request<HomeOverview>('/api/home'));
const { data: cfgAccess } = await useAsyncData('home-cfg-access', () =>
  request<{ canEdit: boolean }>('/api/tenant/config').catch(() => ({ canEdit: false })));
const canConfigure = computed(() => Boolean(cfgAccess.value?.canEdit));

function refreshTasks() {
  if (!document.hidden) void refresh({ dedupe: 'defer' });
}
onMounted(() => document.addEventListener('visibilitychange', refreshTasks));
onScopeDispose(() => { if (import.meta.client) document.removeEventListener('visibilitychange', refreshTasks); });

const trips = computed(() => data.value?.trips ?? (data.value?.trip ? [data.value.trip] : []));
const noticeLabels = { claim_approved: '审批通过', change_approved: '行程变更已批准', change_rejected: '行程变更已拒绝' };
const noticeTime = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const expanded = ref(false);
const invoiceOpen = ref(false);
const mineTodos = computed(() => data.value?.todos.filter((t) => t.audience === 'mine') ?? []);
const waitingTodos = computed(() => data.value?.todos.filter((t) => t.audience === 'waiting') ?? []);
const waiting = computed(() => waitingTodos.value.length);
const primaryReturned = computed(() => mineTodos.value.find((t) => t.kind === 'returned_claim') ?? null);
const secondaryMineTodos = computed(() => primaryReturned.value
  ? mineTodos.value.filter((t) => t.id !== primaryReturned.value!.id)
  : mineTodos.value);

const selectedId = ref('');
const selected = computed(() => trips.value.find((t) => t.id === selectedId.value) ?? data.value?.trip);
const { data: selectedReview } = await useAsyncData(
  () => `home-return-review-${selected.value?.id ?? 'none'}`,
  async () => selected.value ? request<ReviewCard>(`/api/trips/${encodeURIComponent(selected.value.id)}/return-review`) : null,
  { watch: [() => selected.value?.id] },
);
const today = useState('home-day', () => todayShanghai());
const selectedPhase = computed(() => selected.value
  ? tripDatePhase(selected.value.startDate, selected.value.endDate, today.value)
  : { key: 'ended' as const, label: '最近行程', shortLabel: '最近行程', sectionTitle: '最近行程' });
const phase = computed(() => selectedPhase.value.sectionTitle);

const available = computed(() => data.value?.budgetPools?.find((p) => p.projectId === selected.value?.projectId)?.remainingFen
  ?? (selected.value?.id === data.value?.trip?.id ? data.value?.metrics.projectAvailableFen : null));
const budgetPct = computed(() => selected.value?.budgetFen
  ? Math.round((selected.value.estimatedFen / selected.value.budgetFen) * 100)
  : 0);
const keyAllowances = computed(() => (data.value?.allowances ?? []).slice(0, 4));
const totalPortfolioEstimated = computed(() => trips.value.reduce((s, t) => s + t.estimatedFen, 0));
const totalPortfolioBudget = computed(() => Math.max(1, trips.value.reduce((s, t) => s + t.budgetFen, 0)));

const spendTrendPoints = computed(() => {
  const list = [...trips.value].reverse().map((t) => Math.round(t.estimatedFen / 100));
  return list.length >= 2 ? list : [];
});

const portfolioSegments = computed(() => {
  const palette = ['#c52248', '#222222', '#08785d', '#875100'];
  return trips.value.map((t, idx) => ({
    id: t.id,
    label: t.title,
    value: t.estimatedFen,
    color: palette[idx % palette.length]!,
  }));
});

function claimBadgeClass(status: string) {
  if (status === 'returned') return 'bg-[var(--risk-soft)] text-[var(--risk)]';
  if (status === 'approved') return 'bg-[var(--success-soft)] text-[var(--success)]';
  if (status === 'draft') return 'bg-muted text-muted-foreground';
  return 'bg-[var(--pending-soft)] text-[var(--pending)]';
}

const uploadHref = computed(() => selected.value
  ? `/trips/${encodeURIComponent(selected.value.id)}#receipt-upload-section`
  : '/tools?tool=wallet');
const walletHref = computed(() => selected.value
  ? `/tools?tool=wallet&trip=${encodeURIComponent(selected.value.id)}`
  : '/tools?tool=wallet');

// Quick inline compliance precheck widget
const simCityTier = ref<1 | 2>(1);
const simDate = ref(data.value?.trip?.startDate ?? today.value);
watch(selectedId, () => {
  simDate.value = selected.value?.startDate ?? today.value;
  void runQuickCheck();
});
let checkId = 0;
const simNights = ref(2);
const simNightYuan = ref(520);
const simResult = shallowRef<PolicySimulationResult | null>(null);
const simLoading = ref(false);

async function runQuickCheck() {
  const id = ++checkId;
  simResult.value = null;
  simLoading.value = true;
  try {
    const start = simDate.value;
    if (!start || !Number.isInteger(simNights.value) || simNights.value < 1 || simNights.value > 30 || !(simNightYuan.value > 0)) return;
    const checkOutDate = new Date(Date.parse(`${start}T00:00:00Z`) + simNights.value * 86_400_000).toISOString().slice(0, 10);
    const result = await $fetch<PolicySimulationResult>('/api/policies/simulate', {
      method: 'POST',
      body: {
        category: 'hotel',
        cityTier: simCityTier.value,
        level: identity.value?.level || 'P5',
        serviceDate: start,
        checkOut: checkOutDate,
        amountFen: Math.max(0, Math.round(simNightYuan.value * 100 * simNights.value)),
      },
    });
    if (id === checkId) simResult.value = result;
  } catch {
    if (id === checkId) simResult.value = null;
  } finally {
    if (id === checkId) simLoading.value = false;
  }
}

if (import.meta.client) {
  onMounted(() => { void runQuickCheck(); });
}
</script>

<template>
  <div class="page-width max-lg:grid max-lg:grid-cols-1 max-sm:px-4 max-sm:py-3">
    <header class="max-lg:-order-6 mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <div class="flex items-baseline gap-2">
        <h1 class="text-lg font-bold tracking-tight sm:text-2xl">{{ identity?.name ?? '首页' }}</h1>
        <span v-if="identity" class="text-xs text-muted-foreground sm:hidden">{{ identity.department }} · {{ identity.level }}</span>
      </div>
      <div v-if="identity" class="hidden flex-wrap items-center gap-2 text-xs text-muted-foreground sm:flex">
        <span class="rounded-md border border-border bg-card px-2 py-1 font-medium text-foreground">{{ identity.organization }}</span>
        <span>{{ identity.department }} · {{ identity.level }}</span>
        <span v-if="data?.budgetPools?.length" class="rounded-md bg-muted px-2 py-1 tabular-nums">{{ data.budgetPools.length }} 个项目预算池</span>
      </div>
    </header>

    <p v-if="error" role="alert" class="mb-3 flex flex-wrap items-center gap-3 text-sm text-[var(--risk)]">
      首页数据暂不可用。 <UiButton variant="secondary" @click="refresh()">重试</UiButton>
    </p>

    <!-- Primary returned claim alert (never truncated, always links straight to target trip #supplements) -->
    <section
      v-if="primaryReturned"
      aria-label="优先待补件"
      class="max-lg:-order-5 mb-3 rounded-[14px] border border-[var(--risk)]/35 bg-[var(--risk-soft)]/70 p-3.5 sm:mb-4 sm:p-4"
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="rounded bg-[var(--risk)] px-1.5 py-0.5 text-[10px] font-semibold text-white">待补件</span>
            <span class="text-xs font-medium text-[var(--risk)]">财务退回，请优先处理</span>
          </div>
          <p class="text-sm font-semibold text-foreground break-words">{{ primaryReturned.label }}</p>
          <p class="text-xs text-muted-foreground break-words">{{ primaryReturned.meta }}</p>
        </div>
        <UiButton as-child class="min-h-10 shrink-0">
          <NuxtLink :to="primaryReturned.to">
            去补件<ArrowRight class="size-4" aria-hidden="true" />
          </NuxtLink>
        </UiButton>
      </div>
    </section>

    <!-- Quick Action Bar (high above fold on mobile: 拍照收票 / 票夹 / 开票信息 / 更多) -->
    <nav aria-label="常用操作" class="max-lg:-order-3 mb-3 grid grid-cols-4 gap-1.5 sm:mb-4 sm:gap-2">
      <NuxtLink :to="uploadHref"
        class="flex min-h-15 flex-col items-center justify-center gap-1 rounded-xl border border-border bg-card px-1 py-2 text-center text-[11px] font-medium whitespace-nowrap transition-colors hover:border-primary/40 sm:min-h-16 sm:gap-1.5 sm:px-2 sm:text-xs">
        <Camera class="size-4.5 text-primary" aria-hidden="true" />
        <span>拍照收票</span>
      </NuxtLink>
      <NuxtLink :to="walletHref"
        class="flex min-h-15 flex-col items-center justify-center gap-1 rounded-xl border border-border bg-card px-1 py-2 text-center text-[11px] font-medium whitespace-nowrap transition-colors hover:border-primary/40 sm:min-h-16 sm:gap-1.5 sm:px-2 sm:text-xs">
        <Wallet class="size-4.5 text-primary" aria-hidden="true" />
        <span>票夹</span>
      </NuxtLink>
      <button
        v-if="data?.invoiceTitle"
        type="button"
        class="flex min-h-15 flex-col items-center justify-center gap-1 rounded-xl border border-border bg-card px-1 py-2 text-center text-[11px] font-medium whitespace-nowrap transition-colors hover:border-primary/40 sm:min-h-16 sm:gap-1.5 sm:px-2 sm:text-xs"
        @click="invoiceOpen = true"
      >
        <QrCode class="size-4.5 text-primary" aria-hidden="true" />
        <span>开票信息</span>
      </button>
      <NuxtLink v-else to="/policies"
        class="flex min-h-15 flex-col items-center justify-center gap-1 rounded-xl border border-border bg-card px-1 py-2 text-center text-[11px] font-medium whitespace-nowrap transition-colors hover:border-primary/40 sm:min-h-16 sm:gap-1.5 sm:px-2 sm:text-xs">
        <BookOpen class="size-4.5 text-primary" aria-hidden="true" />
        <span>查差标</span>
      </NuxtLink>
      <NuxtLink to="/tools"
        class="flex min-h-15 flex-col items-center justify-center gap-1 rounded-xl border border-border bg-card px-1 py-2 text-center text-[11px] font-medium whitespace-nowrap transition-colors hover:border-primary/40 sm:min-h-16 sm:gap-1.5 sm:px-2 sm:text-xs">
        <Grid2x2 class="size-4.5 text-muted-foreground" aria-hidden="true" />
        <span>更多</span>
      </NuxtLink>
    </nav>

    <!-- Month-Close Countdown Banner -->
    <NuxtLink
      v-if="data?.monthCloseBanner && (data.monthCloseBanner.isUrgent || data.monthCloseBanner.incompleteTripsCount || data.monthCloseBanner.unassignedWalletCount)"
      :to="data.monthCloseBanner.targetHref"
      class="max-lg:order-1 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs transition-colors sm:mb-4"
      :class="data.monthCloseBanner.isUrgent
        ? 'border-[var(--risk)]/40 bg-[var(--risk-soft)] text-[var(--risk)]'
        : 'border-border bg-card text-foreground hover:border-primary/40'"
    >
      <span class="flex flex-wrap items-center gap-1.5 font-medium">
        <Clock class="size-3.5 shrink-0" aria-hidden="true" />
        <span>本月 {{ data.monthCloseBanner.monthCloseDay }} 日关账，剩 <strong class="tabular-nums">{{ data.monthCloseBanner.daysRemaining }}</strong> 天</span>
        <template v-if="data.monthCloseBanner.incompleteTripsCount">
          <span>· {{ data.monthCloseBanner.incompleteTripsCount }} 趟待结清</span>
        </template>
        <template v-if="data.monthCloseBanner.unassignedWalletCount">
          <span>· {{ data.monthCloseBanner.unassignedWalletCount }} 份待分配</span>
        </template>
      </span>
      <span class="font-semibold text-primary">去处理</span>
    </NuxtLink>

    <!-- 3-Step Cold-Start Checklist (only visible to admins who can configure tenant) -->
    <UiCard v-if="canConfigure && data?.coldStart?.visible" as="section" aria-label="快速启用引导" class="max-lg:order-2 mb-4 grid gap-2 border-[var(--coral-border)] bg-[var(--coral-surface)] p-4">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-sm font-semibold">新企业 3 步快速启用</h2>
        <span class="text-xs text-muted-foreground tabular-nums">{{ data.coldStart.steps.filter((s) => s.done).length }} / 3 已完成</span>
      </div>
      <ol class="grid gap-2 text-xs sm:grid-cols-3">
        <li v-for="(step, i) in data.coldStart.steps" :key="step.key">
          <NuxtLink :to="step.href" class="flex items-center gap-2 rounded-lg border px-3 py-2 transition-colors"
            :class="step.done ? 'border-[var(--success)]/30 bg-[var(--success-soft)] text-[var(--success)]' : 'border-border bg-background hover:border-primary'">
            <span class="grid size-5 shrink-0 place-items-center rounded-full border font-semibold"
              :class="step.done ? 'border-[var(--success)]' : 'border-border'">{{ i + 1 }}</span>
            <span class="font-medium">{{ step.label }}</span>
          </NuxtLink>
        </li>
      </ol>
    </UiCard>

    <!-- Hero Trip Passport -->
    <section v-if="data && selected" aria-label="活跃行程通票" class="max-lg:-order-4 mb-3 grid gap-2 sm:mb-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 id="current-trip" class="text-sm font-semibold text-foreground">{{ phase }}</h2>
        <UiChoice v-if="trips.length > 1" label="选择行程" hide-label searchable class="max-w-full sm:max-w-[42%]"
          :model-value="selected?.id" :options="trips.map((item) => ({ value: item.id, label: item.title, description: item.startDate }))"
          @update:model-value="selectedId = $event ?? ''" />
        <div class="flex items-center gap-3">
          <NuxtLink :to="{ path: '/profile', query: { tab: 'trips' } }" class="text-xs font-medium text-primary hover:underline">全部行程</NuxtLink>
          <NuxtLink to="/approvals" class="text-xs font-medium text-muted-foreground hover:text-primary">审批中心</NuxtLink>
        </div>
      </div>
      <TripPassport :trip="selected" :phase="phase" :today="today" :secondary-action="Boolean(primaryReturned)" />
      <ConciergeReviewCard
        v-if="selectedReview && (!primaryReturned || !primaryReturned.to.includes(`/trips/${encodeURIComponent(selected.id)}`)) && ['resolve_evidence', 'confirm_expense', 'review_draft', 'preview'].includes(selectedReview.reason)"
        :card="selectedReview"
      />
    </section>

    <!-- Flush Swiss Hairline KPI Bento Strip (only show budget cards when user has an active trip) -->
    <section v-if="data && selected" aria-label="差旅核心指标" class="max-lg:order-4 hairline-bento mb-4 grid-cols-2 lg:mb-5 lg:grid-cols-4">
      <div class="flex flex-col justify-between gap-2 bg-card px-4 py-3.5 sm:px-5">
        <div class="flex items-center justify-between gap-2">
          <span class="micro-label">{{ phase }}预算</span>
          <span class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums">{{ budgetPct }}%</span>
        </div>
        <div class="flex items-end justify-between gap-3">
          <div>
            <p class="text-xl font-bold tracking-tight tabular-nums">{{ money(selected?.estimatedFen ?? 0) }}</p>
            <p class="text-[11px] text-muted-foreground tabular-nums">核准额度 {{ money(selected?.budgetFen ?? 0) }}</p>
          </div>
          <div class="hidden w-16 shrink-0 lg:block">
            <VizSparkline v-if="spendTrendPoints.length" :points="spendTrendPoints" label="行程预计费用趋势" />
          </div>
        </div>
      </div>

      <div class="flex flex-col justify-between gap-2 bg-card px-4 py-3.5 sm:px-5">
        <div class="flex items-center justify-between gap-2">
          <span class="micro-label">项目可用余额</span>
          <span class="text-[11px] text-muted-foreground tabular-nums">{{ data.budgetPools?.length ?? 1 }} 个预算池</span>
        </div>
        <div>
          <p class="text-xl font-bold tracking-tight tabular-nums">
            {{ available != null ? money(available) : '—' }}
          </p>
          <p class="text-[11px] text-muted-foreground tabular-nums">
            池额合计 {{ money((data.budgetPools ?? []).reduce((s, p) => s + p.remainingFen, 0) || (data.metrics.projectAvailableFen ?? 0)) }}
          </p>
        </div>
      </div>

      <div class="flex flex-col justify-between gap-2 bg-card px-4 py-3.5 sm:px-5">
        <div class="flex items-center justify-between gap-2">
          <span class="micro-label">一线住宿上限</span>
          <span class="rounded bg-[var(--success-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--success)]">V3 现行</span>
        </div>
        <div>
          <p class="text-xl font-bold tracking-tight tabular-nums">
            {{ data.metrics.firstTierHotelCapFen !== null ? `${money(data.metrics.firstTierHotelCapFen)}/晚` : '—' }}
          </p>
          <p class="text-[11px] text-muted-foreground">适用 {{ identity?.level }} 职级</p>
        </div>
      </div>

      <div class="flex flex-col justify-between gap-2 bg-card px-4 py-3.5 sm:px-5">
        <div class="flex items-center justify-between gap-2">
          <span class="micro-label">待我处理</span>
          <span v-if="trips.length > 1" class="rounded bg-[var(--coral-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-primary">{{ trips.length }} 条行程</span>
        </div>
        <div>
          <p class="text-xl font-bold tracking-tight tabular-nums" :class="data.metrics.pendingCount ? 'text-primary' : ''">
            {{ data.metrics.pendingCount }} 项
          </p>
          <p class="text-[11px] text-muted-foreground">
            等待他人 {{ waiting }} 项
          </p>
        </div>
      </div>
    </section>

    <!-- Portfolio Expenditure Allocation Strip -->
    <div v-if="data && portfolioSegments.length > 1" class="max-lg:order-5 mb-4 rounded-xl border border-border bg-card px-4 py-3.5 sm:mb-5 sm:px-5">
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-semibold text-foreground">预算执行分布</span>
        <span class="font-mono text-xs text-muted-foreground tabular-nums">
          预计 {{ money(totalPortfolioEstimated) }} / 批准 {{ money(totalPortfolioBudget) }}
        </span>
      </div>
      <VizSegmentedBar :segments="portfolioSegments" :total="totalPortfolioBudget" :format-value="money" label="差旅费用占总批复预算分布" />
    </div>

    <div class="max-lg:contents lg:grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:gap-6">
      <div class="max-lg:contents lg:grid min-w-0 gap-5">
        <section v-if="!selected && data" aria-labelledby="empty-trip" class="max-lg:-order-4 mb-3 grid gap-2.5">
          <UiCard class="grid min-h-32 content-center justify-items-start gap-2.5 p-5">
            <p id="empty-trip" class="text-sm font-medium text-foreground">暂无进行中的行程</p>
            <div class="flex flex-wrap gap-2">
              <UiButton as-child><NuxtLink to="/trips">规划出差<ArrowRight aria-hidden="true" /></NuxtLink></UiButton>
              <UiButton as-child variant="outline"><NuxtLink to="/profile?tab=trips&section=plans">查看草稿</NuxtLink></UiButton>
            </div>
          </UiCard>
        </section>

        <!-- High-Density Trip Portfolio Table -->
        <section v-if="trips.length > 1" aria-label="全部差旅进展记录" class="max-lg:order-3 overflow-hidden rounded-xl border border-border bg-card">
          <div class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
            <h2 class="text-xs font-semibold text-foreground">行程记录（{{ trips.length }} 项）</h2>
            <NuxtLink :to="{ path: '/profile', query: { tab: 'trips' } }" class="text-xs font-medium text-primary hover:underline">全部列表</NuxtLink>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="border-b border-border bg-muted/20 text-[11px] text-muted-foreground">
                <tr>
                  <th class="px-4 py-2 font-medium">行程与路线</th>
                  <th class="px-3 py-2 font-medium">日期</th>
                  <th class="px-3 py-2 font-medium">预计 / 预算</th>
                  <th class="px-3 py-2 font-medium">状态</th>
                  <th class="px-4 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr v-for="t in trips" :key="t.id" class="dense-row transition-colors hover:bg-muted/40">
                  <td class="px-4 py-2.5">
                    <NuxtLink :to="`/trips/${t.id}`" class="font-semibold text-foreground hover:text-primary">{{ t.title }}</NuxtLink>
                    <div class="text-[11px] text-muted-foreground">{{ t.fromCity }} → {{ t.toCity }}</div>
                  </td>
                  <td class="px-3 py-2.5 text-muted-foreground tabular-nums">
                    <div>{{ tripDates(t.startDate, t.endDate) }}</div>
                    <div class="text-[11px]">{{ tripDaysCount(t.startDate, t.endDate) }} 天</div>
                  </td>
                  <td class="px-3 py-2.5 tabular-nums">
                    <div class="font-semibold">{{ money(t.estimatedFen) }}</div>
                    <div class="mt-1 h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                      <div
                        class="h-full rounded-full"
                        :class="t.estimatedFen > t.budgetFen ? 'bg-[var(--risk)]' : 'bg-[var(--success)]'"
                        :style="{ width: `${Math.min(100, Math.round((t.estimatedFen / Math.max(1, t.budgetFen)) * 100))}%` }"
                      />
                    </div>
                  </td>
                  <td class="px-3 py-2.5">
                    <span
                      v-if="t.claimStatus"
                      class="inline-flex rounded px-1.5 py-0.5 text-[11px] font-medium"
                      :class="claimBadgeClass(t.claimStatus)"
                    >
                      {{ claimStatusLabel(t.claimStatus) }}
                    </span>
                    <span
                      v-else-if="t.pendingChangeStatus === 'pending'"
                      class="inline-flex rounded bg-[var(--pending-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--pending)]"
                    >
                      变更待财务批
                    </span>
                    <span v-else class="inline-flex rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {{ tripDatePhase(t.startDate, t.endDate, today).shortLabel }}
                    </span>
                  </td>
                  <td class="px-4 py-2.5 text-right">
                    <NuxtLink :to="`/trips/${t.id}${t.claimStatus === 'returned' ? '#supplements' : ''}`" class="font-medium text-primary hover:underline">
                      {{ t.claimStatus === 'returned' ? '去补件' : '详情' }}
                    </NuxtLink>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- Dual Assistants Compact Entry -->
        <div class="max-lg:-order-1 max-lg:mb-3 grid grid-cols-2 gap-2.5">
          <UiCard as-child class="group flex min-h-14 items-center gap-2.5 border-[var(--coral-border)] bg-[var(--coral-surface)] px-3.5 py-2.5 transition-colors hover:border-primary sm:min-h-[4.75rem] sm:gap-3 sm:p-4">
            <NuxtLink to="/trips">
              <span class="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground sm:size-9"><Luggage class="size-4" aria-hidden="true" /></span>
              <span class="min-w-0 grid gap-0.5">
                <strong class="truncate text-sm font-semibold">差旅助手</strong>
                <span class="hidden truncate text-xs text-muted-foreground sm:block">改期试算与方案对比</span>
              </span>
              <ArrowRight class="ml-auto hidden size-4 shrink-0 text-primary sm:block" aria-hidden="true" />
            </NuxtLink>
          </UiCard>
          <UiCard as-child class="group flex min-h-14 items-center gap-2.5 px-3.5 py-2.5 transition-colors hover:border-primary sm:min-h-[4.75rem] sm:gap-3 sm:p-4">
            <NuxtLink to="/ask">
              <span class="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-muted sm:size-9"><BookOpen class="size-4" aria-hidden="true" /></span>
              <span class="min-w-0 grid gap-0.5">
                <strong class="truncate text-sm font-semibold">制度问答</strong>
                <span class="hidden truncate text-xs text-muted-foreground sm:block">查差标与版本依据</span>
              </span>
              <ArrowRight class="ml-auto hidden size-4 shrink-0 text-muted-foreground group-hover:text-primary sm:block" aria-hidden="true" />
            </NuxtLink>
          </UiCard>
        </div>

        <UiCard v-if="keyAllowances.length" as="section" aria-label="本人适用标准速览" class="max-lg:order-6 overflow-hidden">
          <div class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
            <h2 class="text-xs font-semibold text-muted-foreground">我的差标（{{ identity?.level }}）</h2>
            <div class="flex items-center gap-3">
              <NuxtLink to="/policies" class="text-xs font-medium text-primary hover:underline">完整标准</NuxtLink>
            </div>
          </div>
          <dl class="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div v-for="item in keyAllowances" :key="item.id" class="px-4 py-3">
              <dt class="text-xs text-muted-foreground">{{ item.label }}</dt>
              <dd class="mt-0.5 text-sm font-semibold tabular-nums">{{ item.limitText }}</dd>
            </div>
          </dl>
        </UiCard>

        <UiCard v-if="selected" class="max-lg:order-7 p-4" aria-label="目的地与交通动态">
          <ToolsTripUpdates :trip="selected" compact />
        </UiCard>
      </div>

      <div class="max-lg:contents lg:grid min-w-0 gap-5">
        <section aria-labelledby="todos" class="max-lg:-order-2 max-lg:mb-3 grid min-w-0 gap-2">
          <div class="flex items-center justify-between gap-2">
            <h2 id="todos" class="text-sm font-semibold text-foreground">
              待办事项
              <span class="ml-1 text-xs font-normal text-muted-foreground tabular-nums">我来处理 {{ mineTodos.length }} · 等待中 {{ waiting }}</span>
            </h2>
          </div>
          <UiCard v-if="data" class="overflow-hidden">
            <ul v-if="(expanded ? data.todos : [...secondaryMineTodos, ...waitingTodos].slice(0, 2)).length" class="divide-y divide-border text-sm">
              <li v-for="todo in (expanded ? data.todos : [...secondaryMineTodos, ...waitingTodos].slice(0, 2))" :key="todo.id">
                <NuxtLink :to="todo.to" class="flex min-h-12 items-center justify-between gap-3 px-4 py-3 hover:bg-muted/50">
                  <div class="min-w-0">
                    <p class="font-medium text-foreground break-words">
                      <span class="mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
                        :class="todo.audience === 'waiting' ? 'bg-muted text-muted-foreground' : 'bg-[var(--coral-soft)] text-primary'">
                        {{ todo.audience === 'waiting' ? '等待中' : '待处理' }}
                      </span>{{ todo.label }}
                    </p>
                    <p class="mt-0.5 text-xs text-muted-foreground break-words">{{ todo.meta }}</p>
                  </div>
                  <ArrowRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </NuxtLink>
              </li>
            </ul>
            <div v-else-if="primaryReturned" class="flex items-center gap-2 px-4 py-3 text-xs text-muted-foreground">
              <CircleCheck class="size-4 shrink-0 text-[var(--success)]" aria-hidden="true" />
              其余事项已处理
            </div>
            <div v-else class="flex min-h-14 items-center gap-2.5 px-4 py-3 text-sm text-muted-foreground">
              <CircleCheck class="size-4 shrink-0 text-[var(--success)]" aria-hidden="true" />
              暂无需要处理的待办
            </div>
            <UiButton v-if="data.todos.length > 2" class="w-full" variant="ghost" :aria-expanded="expanded" @click="expanded = !expanded">
              {{ expanded ? '收起' : '查看全部 ' + data.todos.length + ' 项' }}
            </UiButton>
          </UiCard>
        </section>

        <section v-if="data?.notices?.length" aria-label="审批结果通知" class="max-lg:order-2 mb-3 grid min-w-0 gap-2 lg:mb-0">
          <h2 class="text-sm font-semibold">审批结果</h2>
          <UiCard class="divide-y divide-border">
            <NuxtLink v-for="notice in data.notices" :key="notice.id" :to="notice.to"
              class="flex min-h-12 items-center justify-between gap-2 px-4 py-3 text-sm hover:bg-muted/50">
              <div class="min-w-0">
                <p class="font-medium">{{ noticeLabels[notice.kind] }}</p>
                <p class="truncate text-xs text-muted-foreground">{{ notice.title }}</p>
              </div>
              <time :datetime="notice.at" class="shrink-0 text-xs text-muted-foreground">{{ noticeTime.format(new Date(notice.at)) }}</time>
            </NuxtLink>
          </UiCard>
        </section>

        <!-- Inline Quick Lodging Compliance Simulator Widget -->
        <section aria-label="住宿标准试算" class="max-lg:order-8 overflow-hidden rounded-xl border border-border bg-card">
          <div class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
            <div class="flex items-center gap-1.5">
              <SlidersHorizontal class="size-3.5 text-primary" aria-hidden="true" />
              <h2 class="text-xs font-semibold text-foreground">住宿标准试算</h2>
            </div>
            <NuxtLink to="/policies" class="text-[11px] font-medium text-primary hover:underline">完整试算 →</NuxtLink>
          </div>
          <div class="space-y-3 p-4 text-xs">
            <UiTravelDate v-model="simDate" label="入住日期" @change="runQuickCheck" />
            <div class="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3">
              <UiChoice :model-value="simCityTier" label="城市等级" :options="[{ value: 1, label: '一线城市' }, { value: 2, label: '二线城市' }]"
                @update:model-value="simCityTier = $event ?? 1; runQuickCheck()" />
              <label class="grid min-w-0 gap-1">
                <span class="truncate text-muted-foreground">住宿晚数</span>
                <UiInput v-model.number="simNights" type="number" min="1" max="30" class="tabular-nums" @change="runQuickCheck" />
              </label>
              <label class="grid min-w-0 gap-1">
                <span class="truncate text-muted-foreground">每晚均价 (¥)</span>
                <UiInput v-model.number="simNightYuan" type="number" min="50" step="20" class="tabular-nums" @change="runQuickCheck" />
              </label>
            </div>
            <p v-if="!simResult" role="status">{{ simLoading ? '规则计算中…' : '暂无法判定，请核对日期、晚数和报价。' }}</p>
            <div v-if="simResult" class="rounded-lg border border-border bg-muted/40 p-3">
              <div class="flex items-center justify-between gap-2">
                <span
                  class="flex items-center gap-1 font-semibold"
                  :class="simResult.status === 'exceeds_limit' ? 'text-[var(--risk)]' : simResult.status === 'within_limit' ? 'text-[var(--success)]' : 'text-muted-foreground'"
                >
                  <ShieldCheck class="size-3.5" aria-hidden="true" />
                  {{ simResult.status === 'exceeds_limit' ? `预计超标 ${money(simResult.excessFen)}` : simResult.status === 'within_limit' ? '符合现行差标' : '暂无法判定' }}
                </span>
                <span v-if="simResult.totalCapFen !== null" class="font-mono text-[11px] text-muted-foreground tabular-nums">
                  总限额 {{ money(simResult.totalCapFen) }}
                </span>
              </div>
              <p class="mt-1 text-[11px] text-muted-foreground">{{ simLoading ? '规则计算中…' : simResult.explanation }}</p>
            </div>
          </div>
        </section>

        <section aria-labelledby="recent-sessions" class="max-lg:order-9 grid gap-2.5">
          <div class="flex items-center justify-between">
            <h2 id="recent-sessions" class="text-sm font-semibold text-foreground">近期记录</h2>
          </div>
          <UiCard class="overflow-hidden">
            <ul v-if="data?.recentSessions.length" class="divide-y divide-border text-sm">
              <li v-for="item in data.recentSessions" :key="item.id">
                <NuxtLink
                  :to="{ path: item.kind === 'policy' ? '/ask' : '/trips', query: { session: item.id, branch: item.branchId, ...(item.latestRunId ? { run: item.latestRunId } : {}) } }"
                  class="flex min-h-11 items-center justify-between gap-2 px-4 py-2.5 hover:bg-muted/50"
                >
                  <div class="min-w-0">
                    <p class="truncate font-medium">{{ item.title }}</p>
                    <p class="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                      <span>{{ item.kind === 'policy' ? '制度' : '差旅' }}</span>
                      <span>·</span>
                      <span>{{ runStatusLabel(item.latestStatus) }}</span>
                      <span v-if="item.updatedAt">· {{ shortDate(item.updatedAt) }}</span>
                    </p>
                  </div>
                  <ArrowRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                </NuxtLink>
              </li>
            </ul>
            <div v-else class="flex min-h-16 items-center gap-2.5 px-4 py-4 text-sm text-muted-foreground">
              <Clock class="size-4 shrink-0" aria-hidden="true" />
              <span>暂无历史会话记录</span>
            </div>
          </UiCard>
        </section>
      </div>
    </div>

    <!-- One-tap Invoice Title Sheet / Drawer -->
    <UiAdaptivePanel v-if="data?.invoiceTitle" v-model:open="invoiceOpen" title="开票信息" description="开票时向商家出示二维码或一键复制">
      <TripInvoiceTitleCard :title="data.invoiceTitle" />
    </UiAdaptivePanel>
  </div>
</template>
