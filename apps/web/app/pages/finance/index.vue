<script setup lang="ts">
import { ArrowRight, CheckCircle2, FileSearch, ShieldAlert } from 'lucide-vue-next';
import type { FinanceTripCase, TripActionResolve } from '@travelflow/shared/trip';
import {
  auditRiskSignalLabels,
  reimbursementStatusLabels,
  type BatchPreReviewResult,
  type DuplicateComparePair,
  type ReimbursementStatus,
  type ReimbursementSummary,
} from '@travelflow/shared/receipt';
import { clearPendingCommand, pendingScope, savePendingCommand } from '~/lib/pending-commands';
import { errorStatus, money, moneyChange, shortDate } from '~/lib/ui';

interface FinancePoolOverview {
  showcaseActive: boolean;
  pools: { projectId: string; label: string; budgetMonth: string; remainingFen: number; pendingDeltaFen: number; approvedClaimsCount: number }[];
}

definePageMeta({ layout: false });
useHead({ title: '财务审批' });
const request = useRequestFetch();
const { data: me } = await useAsyncData('finance-me', () => request<{ tenantId: string; actorId: string }>('/api/me'));
const commandKey = useCommandKey();
const { data: cases, error: queueError, refresh } = await useAsyncData('finance-trip-cases', () => request<FinanceTripCase[]>('/api/finance/cases'));
if (errorStatus(queueError.value) === 401) await navigateTo('/auth?next=/finance');

const { data: overview, refresh: refreshOverview } = await useAsyncData('finance-overview', () => request<FinancePoolOverview>('/api/finance/overview'));
const processing = ref('');
const message = ref('');
const failure = ref('');
const filter = ref<Exclude<ReimbursementStatus, 'draft'> | ''>('');
const poolFilter = ref<'all' | 'green' | 'risk' | 'held'>('all');
const selectedBatchIds = ref<string[]>([]);
const batchBusy = ref(false);
const batchResult = ref<BatchPreReviewResult | null>(null);
const compactMode = ref(false);
const visibleQueueLimit = ref(15);
const selectedChangeId = ref('');
const selectedClaimId = ref('');

const { data: reimbursements, error: reimbursementError, refresh: refreshReimbursements } = await useAsyncData(
  'finance-reimbursements',
  () => request<ReimbursementSummary[]>('/api/finance/reimbursements', {
    query: {
      ...(filter.value ? { status: filter.value } : {}),
      ...(poolFilter.value !== 'all' ? { pool: poolFilter.value } : {}),
    },
  }),
  { watch: [filter, poolFilter] },
);

const { data: dupData, refresh: refreshDuplicates } = await useAsyncData(
  'finance-duplicates',
  () => request<{ pairs: DuplicateComparePair[] }>('/api/finance/duplicates'),
);

function toggleBatchSelection(id: string) {
  if (selectedBatchIds.value.includes(id)) selectedBatchIds.value = selectedBatchIds.value.filter((x) => x !== id);
  else selectedBatchIds.value = [...selectedBatchIds.value, id];
}

async function runBatchPreReview() {
  if (!selectedBatchIds.value.length || batchBusy.value) return;
  const targets = (reimbursements.value ?? []).filter((r) => selectedBatchIds.value.includes(r.id) && r.snapshotNo && r.payloadHash);
  if (!targets.length) return;
  batchBusy.value = true;
  failure.value = '';
  batchResult.value = null;
  try {
    batchResult.value = await $fetch<BatchPreReviewResult>('/api/finance/batch-prereview', {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: {
        cases: targets.map((t) => ({ caseId: t.id, expectedVersion: t.version, snapshotNo: t.snapshotNo!, payloadHash: t.payloadHash! })),
      },
    });
    selectedBatchIds.value = [];
    await Promise.all([refreshReimbursements(), refreshOverview(), refreshDuplicates()]);
  } catch {
    failure.value = '批量初审未完成，请刷新后重试。';
  } finally {
    batchBusy.value = false;
  }
}

const exportBusy = ref(false);
const exportMsg = ref('');
async function exportApproved(format: 'csv' | 'xlsx') {
  if (exportBusy.value) return;
  exportBusy.value = true;
  exportMsg.value = '';
  try {
    const blob = await $fetch<Blob>('/api/finance/export', { method: 'POST', body: { format }, responseType: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `travelflow-approved-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    exportMsg.value = `已导出已通过报销单为 .${format}`;
  } catch {
    failure.value = '导账文件生成失败，请重试。';
  } finally {
    exportBusy.value = false;
  }
}

const stats = computed(() => {
  const list = reimbursements.value ?? [];
  return {
    pendingChanges: cases.value?.length ?? 0,
    submitted: list.filter((item) => item.status === 'submitted' || item.status === 'in_review').length,
    resubmitted: list.filter((item) => item.status === 'resubmitted' || item.status === 'returned').length,
    approved: list.filter((item) => item.status === 'approved').length,
  };
});

const totalPoolRemaining = computed(() => (overview.value?.pools ?? []).reduce((s, p) => s + p.remainingFen, 0));
const poolSegments = computed(() => {
  const colors = ['#c52248', '#08785d', '#222222'];
  return (overview.value?.pools ?? []).map((p, idx) => ({
    id: p.projectId,
    label: p.label,
    value: p.remainingFen,
    color: colors[idx % colors.length]!,
  }));
});

const inspectedChange = computed(() =>
  (cases.value ?? []).find((c) => c.changeId === selectedChangeId.value) ?? cases.value?.[0] ?? null,
);
const inspectedClaim = computed(() =>
  (reimbursements.value ?? []).find((r) => r.id === selectedClaimId.value) ?? reimbursements.value?.[0] ?? null,
);

const focusKind = ref<'change' | 'claim'>('change');
const workspaceTab = ref<'queue' | 'analytics' | 'pools'>('queue');
const rejectingId = ref('');
const rejectNote = ref('');
watchEffect(() => {
  if (cases.value?.length && !selectedChangeId.value) focusKind.value = 'change';
  else if (!cases.value?.length && reimbursements.value?.length) focusKind.value = 'claim';
});

async function resolve(entry: FinanceTripCase, decision: TripActionResolve['decision']) {
  if (processing.value) return;
  processing.value = entry.changeId;
  message.value = '';
  failure.value = '';
  const scope = pendingScope(me.value?.tenantId, me.value?.actorId);
  const key = commandKey([entry.action.actionId, entry.action.payloadHash, decision]);
  savePendingCommand(scope, {
    kind: 'action.resolve',
    key,
    resourceId: entry.action.actionId,
    previousStatus: entry.action.status,
    decision,
  });
  try {
    await $fetch(`/api/actions/${encodeURIComponent(entry.action.actionId)}/resolve`, {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: { decision, payloadHash: entry.action.payloadHash },
    });
    clearPendingCommand(scope, 'action.resolve', entry.action.actionId);
    const note = decision === 'reject' && rejectNote.value.trim() ? `（原因：${rejectNote.value.trim()}）` : '';
    rejectingId.value = '';
    rejectNote.value = '';
    message.value = decision === 'approve' ? '已批准，行程和项目预算已更新。' : `已拒绝该行程变更${note}。`;
    await Promise.all([refresh(), refreshOverview(), refreshReimbursements()]);
  } catch (cause) {
    const status = errorStatus(cause);
    if (status === 409 || status === 410) {
      clearPendingCommand(scope, 'action.resolve', entry.action.actionId);
      failure.value = '确认单已失效，请员工重新试算。';
      await refresh();
    } else if (status && status < 500) {
      clearPendingCommand(scope, 'action.resolve', entry.action.actionId);
      failure.value = '审批未通过校验，请核对后重试。';
    } else {
      // Response lost or 5xx: refresh authoritative queues before assuming failure.
      await Promise.allSettled([refresh(), refreshOverview(), refreshReimbursements()]);
      message.value = '尚未确认上次审批响应，已刷新最新队列，请核对单据状态。';
    }
  } finally {
    processing.value = '';
  }
}

function selectClaim(entry: ReimbursementSummary) {
  selectedClaimId.value = entry.id;
  focusKind.value = 'claim';
}

function selectChange(entry: FinanceTripCase) {
  selectedChangeId.value = entry.changeId;
  focusKind.value = 'change';
}

function claimBorderClass(status: ReimbursementStatus) {
  if (status === 'returned') return 'border-l-[3px] border-l-[var(--risk)]';
  if (status === 'submitted' || status === 'resubmitted' || status === 'in_review') return 'border-l-[3px] border-l-[var(--pending)]';
  return 'border-l-[3px] border-l-[var(--success)]';
}
</script>

<template>
  <div class="min-h-dvh bg-muted">
    <header class="sticky top-0 z-10 border-b border-border bg-card">
      <div class="mx-auto flex max-w-[82rem] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
        <div class="flex items-center gap-3">
          <BrandMark compact />
          <span class="text-border">/</span>
          <span class="text-sm font-medium text-foreground">财务工作台</span>
        </div>
        <div class="flex items-center gap-2">
          <NuxtLink to="/approvals" class="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-muted">审批中心</NuxtLink>
          <NuxtLink to="/settings" class="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-muted">企业配置</NuxtLink>
          <UiButton size="sm" variant="outline" :disabled="exportBusy" @click="exportApproved('csv')">导出 CSV</UiButton>
          <UiButton size="sm" variant="outline" :disabled="exportBusy" @click="exportApproved('xlsx')">导出 Excel</UiButton>
          <button
            type="button"
            class="hidden h-8 items-center rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted sm:inline-flex"
            @click="compactMode = !compactMode"
          >
            {{ compactMode ? '紧凑行高' : '标准行高' }}
          </button>
          <NuxtLink to="/auth?next=/finance" class="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted">切换账号</NuxtLink>
        </div>
      </div>
    </header>

    <main class="mx-auto grid w-full max-w-[82rem] gap-5 px-4 py-6 sm:px-8">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-baseline gap-3">
          <h1 class="text-2xl font-bold tracking-tight">财务审批</h1>
          <span class="text-xs text-muted-foreground tabular-nums">
            授权项目池剩余 {{ money(totalPoolRemaining) }}
          </span>
        </div>
        <div class="inline-flex rounded-lg border border-border bg-card p-0.5 text-xs font-medium" role="tablist" aria-label="财务工作区视图">
          <button v-for="t in ([['queue', '单据审核'], ['analytics', '费用分析'], ['pools', '预算池']] as const)" :key="t[0]" type="button"
            role="tab" :aria-selected="workspaceTab === t[0]"
            class="rounded-md border px-3 py-1.5 transition-colors"
            :class="workspaceTab === t[0] ? 'border-border bg-[var(--coral-soft)] font-semibold text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'"
            @click="workspaceTab = t[0]">{{ t[1] }}</button>
        </div>
      </div>

      <!-- Compact Flush KPI Strip (no fake sparkline on empty sample) -->
      <section v-if="!queueError" aria-label="财务工作台概览" class="hairline-bento grid-cols-2 md:grid-cols-4">
        <div class="bg-card px-4 py-2.5">
          <span class="micro-label">待审行程变更</span>
          <p class="mt-0.5 text-lg font-bold tabular-nums" :class="stats.pendingChanges ? 'text-primary' : ''">{{ stats.pendingChanges }} 笔</p>
        </div>
        <div class="bg-card px-4 py-2.5">
          <span class="micro-label">待审 / 审核中报销</span>
          <p class="mt-0.5 text-lg font-bold tabular-nums">{{ stats.submitted }} 笔</p>
        </div>
        <div class="bg-card px-4 py-2.5">
          <span class="micro-label">待补件 / 复核</span>
          <p class="mt-0.5 text-lg font-bold tabular-nums" :class="stats.resubmitted ? 'text-[var(--pending)]' : ''">{{ stats.resubmitted }} 笔</p>
        </div>
        <div class="bg-card px-4 py-2.5">
          <span class="micro-label">审批通过</span>
          <p class="mt-0.5 text-lg font-bold text-[var(--success)] tabular-nums">{{ stats.approved }} 笔</p>
        </div>
      </section>

      <p v-if="exportMsg" role="status" class="rounded-lg border border-[var(--success)]/30 bg-[var(--success-soft)] px-4 py-2 text-xs text-[var(--success)]">{{ exportMsg }}</p>
      <p v-if="message" role="status" class="rounded-lg border border-[#08785D]/30 bg-[#08785D]/10 px-4 py-2.5 text-sm font-medium text-[#08785D]">{{ message }}</p>
      <p v-if="failure" role="alert" class="rounded-lg border border-[var(--risk)]/30 bg-[var(--risk)]/10 px-4 py-2.5 text-sm font-medium text-[var(--risk)]">{{ failure }}</p>
      <p v-if="queueError" role="alert" class="rounded-lg bg-card p-4">
        {{ errorStatus(queueError) === 403 ? '请使用有项目权限的财务账号。' : '暂时无法读取待审变更。' }}
      </p>

      <!-- Analytics tab -->
      <FinanceAnalyticsPanel v-else-if="workspaceTab === 'analytics'" />

      <!-- Budget pools tab -->
      <section v-else-if="workspaceTab === 'pools' && overview?.pools?.length" aria-label="项目预算池实时监控" class="rounded-xl border border-border bg-card p-4 sm:p-5">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-semibold">授权项目预算池分布</h2>
          <span class="font-mono text-xs text-muted-foreground tabular-nums">可用池 {{ overview.pools.length }} 项</span>
        </div>
        <VizSegmentedBar :segments="poolSegments" :format-value="money" label="项目可用预算余额分配" />
        <div class="mt-3 grid gap-2 sm:grid-cols-3">
          <div v-for="pool in overview.pools" :key="pool.projectId" class="rounded-lg border border-border bg-muted/35 px-3 py-2 text-xs tabular-nums">
            <div class="flex items-center justify-between font-medium text-foreground">
              <span>{{ pool.label }}</span>
              <span class="font-mono text-[11px] text-muted-foreground">{{ pool.budgetMonth }}</span>
            </div>
            <div class="mt-1 flex items-center justify-between">
              <span class="font-semibold">{{ money(pool.remainingFen) }}</span>
              <span v-if="pool.pendingDeltaFen" class="text-[11px] text-[#875100]">待批占用 {{ money(pool.pendingDeltaFen) }}</span>
              <span v-else class="text-[11px] text-[#08785D]">审批通过 {{ pool.approvedClaimsCount }} 笔</span>
            </div>
          </div>
        </div>
      </section>
      <UiCard v-else-if="workspaceTab === 'pools'" class="p-6 text-sm text-muted-foreground">暂无预算池数据。</UiCard>

      <!-- Default Master-Detail Audit Workspace (FIRST above the fold!) -->
      <div v-else class="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div class="grid min-w-0 gap-5">
          <!-- Reimbursement Audit Queue -->
          <UiCard as="section" aria-label="报销审核队列" class="grid gap-3 overflow-hidden p-4 sm:p-5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="font-semibold">报销审核队列</h2>
                <div class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
                  <button v-for="p in ([['all', '全部'], ['green', '合规绿灯池'], ['risk', '异常预警'], ['held', '抽检锁定']] as const)" :key="p[0]" type="button"
                    class="rounded-md border px-2 py-0.5 transition-colors"
                    :class="poolFilter === p[0] ? 'border-border bg-background font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
                    @click="poolFilter = p[0]; selectedBatchIds = []">{{ p[1] }}</button>
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <UiButton v-if="selectedBatchIds.length" size="sm" :disabled="batchBusy" @click="runBatchPreReview">
                  批量初审 ({{ selectedBatchIds.length }})
                </UiButton>
                <UiChoice v-model="filter" label="报销状态" :options="[{ value: '', label: '全部' }, ...(['submitted','in_review','returned','resubmitted','approved'] as const)
                  .map(value => ({ value, label: reimbursementStatusLabels[value] }))]" />
              </div>
            </div>
            <div v-if="batchResult" role="status" class="rounded-lg border border-[var(--success)]/30 bg-[var(--success-soft)]/70 px-3 py-2 text-xs text-foreground">
              <strong>批量初审完成</strong> · 种子 <code class="font-mono">{{ batchResult.samplingSeed }}</code> ·
              通过 <strong>{{ batchResult.approvedCaseIds.length }}</strong> 笔 ·
              随机抽检锁定 <strong>{{ batchResult.heldCaseIds.length }}</strong> 笔 ·
              异常踢出 <strong>{{ batchResult.kickedCases.length }}</strong> 笔
            </div>
            <p v-if="reimbursementError" role="alert" class="text-sm text-muted-foreground">暂时无法读取报销审核队列。</p>
            <ul v-else-if="reimbursements?.length" class="divide-y divide-border overflow-hidden rounded-lg border border-border">
              <li
                v-for="entry in reimbursements.slice(0, visibleQueueLimit)"
                :key="entry.id"
                class="transition-colors hover:bg-muted/40"
                :class="[
                  claimBorderClass(entry.status),
                  focusKind === 'claim' && inspectedClaim?.id === entry.id ? 'bg-[var(--coral-soft)]/35' : 'bg-card',
                ]"
                @mouseenter="selectClaim(entry)"
                @focusin="selectClaim(entry)"
              >
                <div class="flex items-center gap-2 px-3">
                  <input v-if="['submitted','resubmitted','in_review'].includes(entry.status)" type="checkbox"
                    :checked="selectedBatchIds.includes(entry.id)" :aria-label="`选择 ${entry.tripTitle}`"
                    class="size-4 shrink-0 accent-[var(--primary)]" @change="toggleBatchSelection(entry.id)" />
                <NuxtLink
                  :to="`/finance/cases/${entry.id}`"
                  class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3 hover:text-primary"
                  :class="compactMode ? 'py-2' : 'min-h-14 py-3'"
                >
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <p class="font-semibold">{{ entry.tripTitle }}</p>
                      <span class="rounded bg-muted px-2 py-0.5 text-xs font-medium text-foreground">{{ reimbursementStatusLabels[entry.status] }}</span>
                      <span v-if="entry.randomAuditHold" class="rounded bg-[var(--pending-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--pending)]">随机抽检锁定</span>
                      <span v-else-if="entry.greenPoolEligible" class="rounded bg-[var(--success-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--success)]">绿灯</span>
                      <span v-for="sig in (entry.riskSignals ?? []).slice(0, 2)" :key="sig.code" class="rounded bg-[var(--risk-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--risk)]">
                        {{ auditRiskSignalLabels[sig.code] }}
                      </span>
                    </div>
                    <p class="mt-0.5 font-mono text-xs text-muted-foreground tabular-nums">
                      {{ entry.tripId }} · v{{ entry.version }} · 更新于 {{ shortDate(entry.updatedAt) }}
                      <template v-if="entry.settlement"> · 应打员工 {{ money(entry.settlement.employeeReimburseFen) }}</template>
                    </p>
                  </div>
                  <p class="flex items-center gap-2 text-sm tabular-nums">
                    <strong>{{ money(entry.totalFen) }}</strong>
                    <span class="inline-flex items-center gap-1 text-xs font-medium text-primary">查看报销单<ArrowRight class="size-3.5" aria-hidden="true" /></span>
                  </p>
                </NuxtLink>
                </div>
              </li>
            </ul>
            <div v-if="(reimbursements?.length ?? 0) > visibleQueueLimit" class="flex justify-center pt-1">
              <UiButton size="sm" variant="ghost" @click="visibleQueueLimit += 15">加载更多（剩余 {{ (reimbursements?.length ?? 0) - visibleQueueLimit }} 笔）</UiButton>
            </div>
            <div v-else-if="!reimbursements?.length" class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span>当前筛选下没有报销单。</span>
              <UiButton v-if="filter" size="sm" variant="outline" @click="filter = ''">查看全部</UiButton>
            </div>
          </UiCard>

          <!-- Duplicate Compare Panel -->
          <FinanceDuplicateCompare :pairs="dupData?.pairs ?? []" />

          <!-- Pending Trip Changes Queue -->
          <p v-if="!cases?.length" class="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">当前没有待审的行程变更。</p>
          <section v-else aria-label="待审行程变更" class="grid gap-3">
            <UiCard
              v-for="entry in cases"
              :key="entry.changeId"
              as="article"
              class="grid gap-3.5 border-l-[3px] border-l-[var(--risk)] px-4 py-4 transition-colors sm:px-5"
              :class="focusKind === 'change' && inspectedChange?.changeId === entry.changeId ? 'border-primary' : ''"
              @mouseenter="selectChange(entry)"
              @focusin="selectChange(entry)"
            >
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div class="flex flex-wrap items-center gap-2">
                    <h2 class="font-semibold">{{ entry.tripTitle }}</h2>
                    <span v-if="entry.forceMajeure" class="rounded bg-[var(--coral-soft)] px-2 py-0.5 text-xs font-medium text-primary">不可抗力特批申请</span>
                  </div>
                  <p class="mt-0.5 font-mono text-xs text-muted-foreground">{{ entry.tripId }} · {{ entry.scenario }} · 返程 {{ entry.returnDate }}</p>
                </div>
                <p v-if="entry.excessFen" class="rounded bg-[var(--risk-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--risk)] tabular-nums">
                  超预算 {{ money(entry.excessFen) }}
                </p>
              </div>
              <dl class="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-border bg-border text-sm tabular-nums">
                <div class="bg-muted/30 px-3 py-2"><dt class="text-xs text-muted-foreground">原估算</dt><dd class="mt-0.5 font-medium">{{ money(entry.baselineFen) }}</dd></div>
                <div class="bg-card px-3 py-2"><dt class="text-xs text-muted-foreground">新估算</dt><dd class="mt-0.5 font-semibold">{{ money(entry.totalFen) }}</dd></div>
                <div class="bg-card px-3 py-2"><dt class="text-xs text-muted-foreground">新增占用</dt><dd class="mt-0.5 font-semibold text-primary">{{ moneyChange(entry.deltaFen) }}</dd></div>
              </dl>
              <div class="grid gap-1 text-sm">
                <p class="break-words">{{ entry.reason }}</p>
                <p class="text-xs text-muted-foreground">已关联 {{ entry.evidenceIds.length }} 条试算证据</p>
                <p v-for="source in entry.sources" :key="source.anchorId" class="break-all font-mono text-xs text-muted-foreground">
                  {{ source.title }} {{ source.versionLabel }} · {{ source.anchorId }}
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                <UiButton class="min-h-10" :disabled="Boolean(processing)" @click="resolve(entry, 'approve')">批准行程变更</UiButton>
                <UiButton class="min-h-10" variant="outline" :disabled="Boolean(processing)"
                  @click="rejectingId = rejectingId === entry.changeId ? '' : entry.changeId; rejectNote = ''">拒绝行程变更</UiButton>
                <UiButton class="ml-auto hidden min-h-10 lg:inline-flex" size="sm" variant="ghost" @click="selectChange(entry)">检视摘要</UiButton>
              </div>
              <form v-if="rejectingId === entry.changeId" class="grid gap-2 rounded-lg border border-[var(--risk)]/30 bg-[var(--risk-soft)]/50 p-3 text-xs"
                @submit.prevent="resolve(entry, 'reject')">
                <label class="grid gap-1 font-medium text-foreground">拒绝说明（可选，用于核对记录）
                  <UiInput v-model.trim="rejectNote" maxlength="200" placeholder="例如：请改选协议酒店后再提报" />
                </label>
                <div class="flex flex-wrap gap-2">
                  <UiButton type="submit" size="sm" variant="outline" class="border-[var(--risk)]/40 text-[var(--risk)]" :disabled="Boolean(processing)">确认拒绝此变更</UiButton>
                  <UiButton type="button" size="sm" variant="ghost" @click="rejectingId = ''">取消</UiButton>
                </div>
              </form>
            </UiCard>
          </section>
        </div>

        <!-- Sticky Audit Inspector Drawer (Desktop) -->
        <aside aria-label="报销审核摘要抽屉" class="sticky top-20 hidden rounded-xl border border-border bg-card p-5 lg:grid lg:gap-4">
          <div class="flex items-center justify-between border-b border-border pb-3">
            <div class="flex items-center gap-2">
              <FileSearch class="size-4 text-primary" aria-hidden="true" />
              <h2 class="text-sm font-semibold">报销审核摘要</h2>
            </div>
            <div class="flex gap-1 text-[11px]">
              <button
                type="button"
                class="rounded px-2 py-0.5"
                :class="focusKind === 'change' ? 'bg-[var(--coral-soft)] font-semibold text-primary' : 'text-muted-foreground'"
                @click="focusKind = 'change'"
              >
                变更单
              </button>
              <button
                type="button"
                class="rounded px-2 py-0.5"
                :class="focusKind === 'claim' ? 'bg-[var(--coral-soft)] font-semibold text-primary' : 'text-muted-foreground'"
                @click="focusKind = 'claim'"
              >
                报销单
              </button>
            </div>
          </div>

          <template v-if="focusKind === 'change' && inspectedChange">
            <div class="space-y-3 text-xs">
              <div class="flex items-center justify-between">
                <span class="text-sm font-semibold">{{ inspectedChange.tripTitle }}</span>
                <span class="rounded bg-[var(--risk)]/10 px-2 py-0.5 font-medium text-[var(--risk)]">待批行程变更</span>
              </div>
              <p class="leading-relaxed text-muted-foreground">{{ inspectedChange.reason }}</p>
              <div class="rounded-lg border border-border bg-muted/40 p-3 tabular-nums">
                <div class="flex justify-between py-1"><span>变更前基准</span><span class="font-medium">{{ money(inspectedChange.baselineFen) }}</span></div>
                <div class="flex justify-between py-1"><span>新方案总额</span><span class="font-semibold">{{ money(inspectedChange.totalFen) }}</span></div>
                <div class="flex justify-between border-t border-border pt-1.5 text-primary">
                  <span>需池额补增</span><span class="font-bold">{{ moneyChange(inspectedChange.deltaFen) }}</span>
                </div>
              </div>
              <div class="space-y-1.5">
                <span class="micro-label">命中制度依据</span>
                <div v-for="s in inspectedChange.sources" :key="s.anchorId" class="rounded border border-border px-2.5 py-1.5 font-mono text-[11px]">
                  {{ s.title }} {{ s.versionLabel }} · {{ s.anchorId }}
                </div>
              </div>
            </div>
          </template>

          <template v-else-if="focusKind === 'claim' && inspectedClaim">
            <div class="space-y-3 text-xs">
              <div class="flex items-center justify-between">
                <span class="text-sm font-semibold">{{ inspectedClaim.tripTitle }}</span>
                <span class="rounded bg-muted px-2 py-0.5 font-medium">{{ reimbursementStatusLabels[inspectedClaim.status] }}</span>
              </div>
              <div class="rounded-lg border border-border bg-muted/40 p-3 tabular-nums">
                <div class="flex justify-between py-1"><span>关联行程</span><span class="font-mono">{{ inspectedClaim.tripId }}</span></div>
                <div class="flex justify-between py-1"><span>申报版本</span><span>v{{ inspectedClaim.version }}</span></div>
                <div class="flex justify-between border-t border-border pt-1.5 font-semibold text-foreground">
                  <span>核定总额</span><span>{{ money(inspectedClaim.totalFen) }}</span>
                </div>
              </div>
              <p class="flex items-center gap-1.5 text-muted-foreground">
                <ShieldAlert v-if="inspectedClaim.status === 'returned'" class="size-3.5 text-[var(--risk)]" aria-hidden="true" />
                <CheckCircle2 v-else class="size-3.5 text-[#08785D]" aria-hidden="true" />
                点击下方按钮进入三栏凭证比对与原始文件稽核
              </p>
              <UiButton as-child class="w-full">
                <NuxtLink :to="`/finance/cases/${inspectedClaim.id}`">进入三栏完整稽核<ArrowRight class="size-3.5" aria-hidden="true" /></NuxtLink>
              </UiButton>
            </div>
          </template>

          <p v-else class="py-6 text-center text-xs text-muted-foreground">从左侧悬停或选择一笔单据即可快速检视金额差与制度锚点。</p>
        </aside>
      </div>
    </main>
  </div>
</template>
