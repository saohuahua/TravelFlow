<script setup lang="ts">
import { ArrowRight, BookOpen, CircleCheck, Clock, ShieldCheck, SlidersHorizontal, Sparkles } from 'lucide-vue-next';
import type { PolicySimulationResult } from '@travelflow/shared/policy';
import type { HomeOverview, Identity } from '@travelflow/shared/protocol';
import { money, runStatusLabel, shortDate, tripDates, tripDaysCount } from '~/lib/ui';

definePageMeta({ middleware: 'employee' });
useHead({ title: '首页' });
const identity = useState<Identity | null>('identity');
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData('employee-home', () => request<HomeOverview>('/api/home'));

function refreshTasks() {
  if (!document.hidden) void refresh({ dedupe: 'defer' });
}
onMounted(() => document.addEventListener('visibilitychange', refreshTasks));
onScopeDispose(() => { if (import.meta.client) document.removeEventListener('visibilitychange', refreshTasks); });

const trips = computed(() => data.value?.trips ?? (data.value?.trip ? [data.value.trip] : []));
const noticeLabels = { claim_approved:'报销已批准', change_approved:'行程变更已批准', change_rejected:'行程变更已拒绝' };
const noticeTime = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const expanded = ref(false);
const waiting = computed(() => data.value?.todos.filter(t => t.audience === 'waiting').length ?? 0);
const selectedId = ref('');
const selected = computed(() => trips.value.find(t => t.id === selectedId.value) ?? data.value?.trip);
const today = useState('home-day', () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date()));
const phase = computed(() => !selected.value ? '最近行程' : selected.value.startDate > today.value ? '即将出发'
  : selected.value.endDate < today.value ? '最近行程' : '当前行程');
const available = computed(() => data.value?.budgetPools?.find(p => p.projectId === selected.value?.projectId)?.remainingFen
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

const claimBadges: Record<string, { label: string; cls: string }> = {
  returned: { label: '退回待补件', cls: 'bg-[var(--risk-soft)] text-[var(--risk)]' },
  approved: { label: '报销已归档', cls: 'bg-[var(--success-soft)] text-[var(--success)]' },
  submitted: { label: '报销审核中', cls: 'bg-[var(--pending-soft)] text-[var(--pending)]' },
  in_review: { label: '财务复核中', cls: 'bg-[var(--pending-soft)] text-[var(--pending)]' },
  resubmitted: { label: '已补件复核', cls: 'bg-[var(--pending-soft)] text-[var(--pending)]' },
  draft: { label: '报销草稿', cls: 'bg-muted text-muted-foreground' },
};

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
  <div class="page-width max-lg:grid max-lg:grid-cols-1">
    <header class="max-lg:-order-5 mb-4 flex flex-wrap items-baseline justify-between gap-2">
      <div>
        <span class="micro-label max-sm:hidden">个人工作台</span>
        <h1 class="mt-0.5 text-[1.625rem] font-bold tracking-tight">{{ identity?.name }}，欢迎回来</h1>
      </div>
      <div v-if="identity" class="hidden flex-wrap items-center gap-2 text-xs text-muted-foreground sm:flex">
        <span class="rounded-md border border-border bg-card px-2 py-1 font-medium text-foreground">{{ identity.organization }}</span>
        <span>{{ identity.department }} · {{ identity.level }}</span>
        <span v-if="data?.budgetPools?.length" class="rounded-md bg-muted px-2 py-1 tabular-nums">{{ data.budgetPools.length }} 个项目预算池</span>
      </div>
    </header>

      <p v-if="error" role="alert" class="mb-4 flex flex-wrap items-center gap-3 text-sm text-[var(--risk)]">
      首页数据暂不可用。 <UiButton variant="secondary" @click="refresh()">重试</UiButton>
    </p>

    <!-- Month-Close Countdown Banner -->
    <NuxtLink
      v-if="data?.monthCloseBanner"
      :to="data.monthCloseBanner.targetHref"
      class="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs transition-colors"
      :class="data.monthCloseBanner.isUrgent
        ? 'border-[var(--risk)]/40 bg-[var(--risk-soft)] text-[var(--risk)]'
        : 'border-border bg-card text-foreground hover:border-primary/40'"
    >
      <span class="flex items-center gap-2 font-medium">
        <Clock class="size-3.5 shrink-0" aria-hidden="true" />
        距本月 {{ data.monthCloseBanner.monthCloseDay }} 日关账剩 <strong class="tabular-nums">{{ data.monthCloseBanner.daysRemaining }}</strong> 天
        <template v-if="data.monthCloseBanner.incompleteTripsCount || data.monthCloseBanner.unassignedWalletCount">
          · 当前有 <strong>{{ data.monthCloseBanner.incompleteTripsCount }}</strong> 趟行程未结清报销
          <template v-if="data.monthCloseBanner.unassignedWalletCount">、<strong>{{ data.monthCloseBanner.unassignedWalletCount }}</strong> 份待归属票据</template>
        </template>
      </span>
      <span class="font-semibold text-primary">立即处理 →</span>
    </NuxtLink>

    <!-- 3-Step Cold-Start Checklist (new tenant) -->
    <UiCard v-if="data?.coldStart?.visible" as="section" aria-label="快速启用引导" class="mb-4 grid gap-2 border-[var(--coral-border)] bg-[var(--coral-surface)] p-4">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-sm font-semibold">新企业 3 步快速启用</h2>
        <span class="text-xs text-muted-foreground tabular-nums">{{ data.coldStart.steps.filter(s => s.done).length }} / 3 已完成</span>
      </div>
      <ol class="grid gap-2 sm:grid-cols-3 text-xs">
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

    <!-- Hero Trip Passport (7:3 layout, above KPI strip) -->
    <section v-if="data && selected" aria-label="活跃行程通票" class="mb-5 grid gap-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 id="current-trip" class="text-sm font-semibold text-foreground">{{ phase }}</h2>
        <UiChoice v-if="trips.length > 1" label="选择行程" hide-label searchable class="max-w-full sm:max-w-[42%]"
          :model-value="selected?.id" :options="trips.map(item => ({ value: item.id, label: item.title, description: item.startDate }))"
          @update:model-value="selectedId = $event ?? ''" />
        <div class="flex items-center gap-3">
          <NuxtLink :to="{ path: '/profile', query: { tab: 'trips' } }" class="text-xs font-medium text-primary hover:underline">查看全部行程 →</NuxtLink>
          <NuxtLink to="/approvals" class="text-xs font-medium text-muted-foreground hover:text-primary">审批中心</NuxtLink>
          <NuxtLink to="/tools" class="text-xs font-medium text-primary hover:underline">工具中心</NuxtLink>
        </div>
      </div>
      <TripTripPassport :trip="selected" :phase="phase" :today="today" />
      <UiCard v-if="selected.claimStatus" class="p-3">
        <TripLogisticsProgressBar :status="selected.claimStatus" />
      </UiCard>
    </section>

    <!-- Flush Swiss Hairline KPI Bento Strip (sunk beneath Trip Passport) -->
    <section v-if="data" aria-label="差旅核心指标" class="hairline-bento mb-5 grid-cols-2 lg:grid-cols-4">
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
          <span class="rounded bg-[var(--success-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--success)]">当前版本 V3</span>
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
          <span class="micro-label">待处理事项</span>
          <span v-if="trips.length > 1" class="rounded bg-[var(--coral-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-primary">{{ trips.length }} 条行程</span>
        </div>
        <div>
          <p class="text-xl font-bold tracking-tight tabular-nums" :class="data.metrics.pendingCount ? 'text-primary' : ''">
            {{ data.metrics.pendingCount }} 项
          </p>
          <p class="text-[11px] text-muted-foreground">
            另有 {{ waiting }} 项等待处理
          </p>
        </div>
      </div>
    </section>

    <!-- Portfolio Expenditure Allocation Strip -->
    <div v-if="data && portfolioSegments.length" class="max-lg:order-2 mb-5 rounded-xl border border-border bg-card px-4 py-3.5 sm:px-5">
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="micro-label">预算执行分布</span>
          <span class="text-xs font-medium text-muted-foreground">各行程预计开销占批复总额比例</span>
        </div>
        <span class="font-mono text-xs text-muted-foreground tabular-nums">
          预计 {{ money(totalPortfolioEstimated) }} / 批复总额 {{ money(totalPortfolioBudget) }}
        </span>
      </div>
      <VizSegmentedBar :segments="portfolioSegments" :total="totalPortfolioBudget" :format-value="money" label="差旅费用占总批复预算分布" />
    </div>

    <div class="max-lg:contents lg:grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:gap-6">
      <div class="max-lg:contents lg:grid min-w-0 gap-5">
        <section v-if="!selected && data" aria-labelledby="empty-trip" class="max-lg:-order-4 grid gap-2.5">
          <UiCard class="grid min-h-36 content-center justify-items-start gap-2 p-5">
            <p id="empty-trip" class="text-sm text-muted-foreground">暂无当前行程</p>
            <UiButton as-child><NuxtLink to="/trips">开始差旅规划<ArrowRight aria-hidden="true" /></NuxtLink></UiButton>
          </UiCard>
        </section>

        <TripInvoiceTitleCard v-if="data?.invoiceTitle" :title="data.invoiceTitle" compact />

        <UiCard v-if="selected" class="p-4" aria-label="目的地与交通动态">
          <ToolsTripUpdates :trip="selected" compact />
        </UiCard>

        <!-- High-Density Trip Portfolio Table (visible whenever >=1 trips, highlighted when showcase >1) -->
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
                  <th class="px-3 py-2 font-medium">流程节点</th>
                  <th class="px-4 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr v-for="t in trips" :key="t.id" class="dense-row transition-colors hover:bg-muted/40">
                  <td class="px-4 py-2.5">
                    <NuxtLink :to="`/trips/${t.id}`" class="font-semibold text-foreground hover:text-primary">{{ t.title }}</NuxtLink>
                    <div class="font-mono text-[11px] text-muted-foreground">{{ t.id }} · {{ t.fromCity }} → {{ t.toCity }}</div>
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
                      v-if="t.claimStatus && claimBadges[t.claimStatus]"
                      class="inline-flex rounded px-1.5 py-0.5 text-[11px] font-medium"
                      :class="claimBadges[t.claimStatus]!.cls"
                    >
                      {{ claimBadges[t.claimStatus]!.label }}
                    </span>
                    <span
                      v-else-if="t.pendingChangeStatus === 'pending'"
                      class="inline-flex rounded bg-[var(--pending-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--pending)]"
                    >
                      变更待财务批
                    </span>
                    <span v-else class="inline-flex rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{{ t.endDate < today ? '行程已结束' : t.startDate > today ? '即将出发' : '进行中' }}</span>
                  </td>
                  <td class="px-4 py-2.5 text-right">
                    <NuxtLink :to="`/trips/${t.id}`" class="font-medium text-primary hover:underline">详情</NuxtLink>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- Dual AI Assistants + Allowances Compact Grid -->
        <div class="max-lg:-order-2 max-lg:mb-4 grid gap-3 sm:grid-cols-2 max-sm:[&>a]:min-h-14 max-sm:[&>a]:py-2">
          <UiCard as-child class="group flex min-h-[5.25rem] items-center gap-3.5 border-[var(--coral-border)] bg-[var(--coral-surface)] p-4 transition-colors hover:border-primary">
            <NuxtLink to="/trips">
              <span class="grid size-10 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground"><Sparkles class="size-4" aria-hidden="true" /></span>
              <span class="grid gap-0.5"><strong class="text-sm font-semibold">差旅助手</strong><span class="text-xs text-muted-foreground">行程变更分析与方案比价</span></span>
              <ArrowRight class="ml-auto size-4 shrink-0 text-primary" aria-hidden="true" />
            </NuxtLink>
          </UiCard>
          <UiCard as-child class="group flex min-h-[5.25rem] items-center gap-3.5 p-4 transition-colors hover:border-primary">
            <NuxtLink to="/ask">
              <span class="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-muted"><BookOpen class="size-4" aria-hidden="true" /></span>
              <span class="grid gap-0.5"><strong class="text-sm font-semibold">制度问答</strong><span class="text-xs text-muted-foreground">查差旅标准与版本出处</span></span>
              <ArrowRight class="ml-auto size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
            </NuxtLink>
          </UiCard>
        </div>

        <UiCard v-if="keyAllowances.length" as="section" aria-label="本人适用标准速览" class="overflow-hidden">
          <div class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
            <h2 class="text-xs font-semibold text-muted-foreground">差旅标准速览（{{ identity?.level }}）</h2>
            <div class="flex items-center gap-3">
              <NuxtLink to="/policies" class="text-xs font-medium text-primary hover:underline">差标矩阵与试算</NuxtLink>
              <NuxtLink to="/profile" class="text-xs font-medium text-muted-foreground hover:text-foreground">完整标准</NuxtLink>
            </div>
          </div>
          <dl class="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div v-for="item in keyAllowances" :key="item.id" class="px-4 py-3">
              <dt class="text-xs text-muted-foreground">{{ item.label }}</dt>
              <dd class="mt-0.5 text-sm font-semibold tabular-nums">{{ item.limitText }}</dd>
            </div>
          </dl>
        </UiCard>
      </div>

      <div class="max-lg:contents lg:grid min-w-0 gap-5">
        <section aria-labelledby="todos" class="max-lg:-order-3 max-lg:my-3 grid min-w-0 gap-2.5">
          <h2 id="todos" class="text-sm font-semibold text-foreground">待办事项 <span class="text-xs text-muted-foreground">我来处理 {{ data?.metrics.pendingCount ?? 0 }} · 等待中 {{ waiting }}</span></h2>
          <UiCard v-if="data" class="overflow-hidden">
            <ul v-if="data.todos.length" class="divide-y divide-border text-sm">
              <li v-for="todo in expanded ? data.todos : data.todos.slice(0, 2)" :key="todo.id">
                <NuxtLink :to="todo.to" class="flex min-h-12 items-center justify-between gap-3 px-4 py-3 hover:bg-muted/50">
                  <div class="min-w-0">
                    <p class="truncate font-medium text-foreground"><span class="mr-1 text-xs text-muted-foreground">{{ todo.audience === 'waiting' ? '等待中' : '待处理' }}</span>{{ todo.label }}</p>
                    <p class="mt-0.5 text-xs text-muted-foreground">{{ todo.meta }}</p>
                  </div>
                  <ArrowRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </NuxtLink>
              </li>
            </ul>
            <div v-else class="flex min-h-[7rem] items-center gap-3 p-5 text-sm text-muted-foreground">
              <CircleCheck class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              暂无需要处理的待办
            </div>
            <UiButton v-if="data.todos.length > 2" class="w-full" variant="ghost" :aria-expanded="expanded" @click="expanded = !expanded">
              {{ expanded ? '收起' : '查看全部 ' + data.todos.length + ' 项' }}
            </UiButton>
          </UiCard>
        </section>

        <section v-if="data?.notices?.length" aria-label="审批结果通知" class="grid min-w-0 gap-2">
          <h2 class="text-sm font-semibold">审批结果通知 <span class="text-xs font-normal text-muted-foreground">仅站内展示 · 最近 5 条以内</span></h2>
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
        <section aria-label="住宿标准试算" class="overflow-hidden rounded-xl border border-border bg-card">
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

        <section aria-labelledby="recent-sessions" class="grid gap-2.5">
          <div class="flex items-center justify-between">
            <h2 id="recent-sessions" class="text-sm font-semibold text-foreground">近期处理记录</h2>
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
            <div v-else class="flex min-h-[6rem] items-center gap-2.5 px-4 py-5 text-sm text-muted-foreground">
              <Clock class="size-4 shrink-0" aria-hidden="true" />
              <span>暂无历史会话记录</span>
            </div>
          </UiCard>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
@media (max-width: 639px) {
  .home-summary :deep(> div:first-child) { padding: .75rem 1rem; }
  .home-summary :deep(h2 + div) { display: flex; flex-wrap: wrap; margin-top: .25rem; font-size: .75rem; }
}
</style>
