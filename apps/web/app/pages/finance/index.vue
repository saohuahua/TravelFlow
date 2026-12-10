<script setup lang="ts">
import { ArrowRight } from 'lucide-vue-next';
import type { FinanceTripCase, TripActionResolve } from '@travelflow/shared/trip';
import { reimbursementStatusLabels, type ReimbursementStatus, type ReimbursementSummary } from '@travelflow/shared/receipt';
import { errorStatus, money, moneyChange, shortDate } from '~/lib/ui';

definePageMeta({ layout: false });
useHead({ title: '财务审批' });
const request = useRequestFetch();
const { data: cases, error: queueError, refresh } = await useAsyncData('finance-trip-cases', () => request<FinanceTripCase[]>('/api/finance/cases'));
if (errorStatus(queueError.value) === 401) await navigateTo('/auth?next=/finance');
const processing = ref('');
const message = ref('');
const failure = ref('');
const filter = ref<Exclude<ReimbursementStatus, 'draft'> | ''>('');
const { data: reimbursements, error: reimbursementError } = await useAsyncData('finance-reimbursements',
  () => request<ReimbursementSummary[]>('/api/finance/reimbursements', { query: filter.value ? { status: filter.value } : {} }),
  { watch: [filter] });

const stats = computed(() => {
  const list = reimbursements.value ?? [];
  return {
    pendingChanges: cases.value?.length ?? 0,
    submitted: list.filter((item) => item.status === 'submitted' || item.status === 'in_review').length,
    resubmitted: list.filter((item) => item.status === 'resubmitted' || item.status === 'returned').length,
    approved: list.filter((item) => item.status === 'approved').length,
  };
});

async function resolve(entry: FinanceTripCase, decision: TripActionResolve['decision']) {
  if (processing.value) return;
  processing.value = entry.changeId;
  message.value = '';
  failure.value = '';
  try {
    await $fetch(`/api/actions/${encodeURIComponent(entry.action.actionId)}/resolve`, { method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() }, body: { decision, payloadHash: entry.action.payloadHash } });
    message.value = decision === 'approve' ? '已批准，行程和项目预算已更新。' : '已拒绝该行程变更。';
    await refresh();
  } catch (cause) {
    const status = errorStatus(cause);
    failure.value = status === 409 || status === 410 ? '确认单已失效，请员工重新试算。' : '处理暂未完成，请重试。';
    if (status === 409 || status === 410) await refresh();
  } finally { processing.value = ''; }
}
</script>

<template>
  <div class="min-h-dvh bg-muted">
    <header class="border-b border-border bg-card">
      <div class="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <div class="flex items-center gap-3">
          <BrandMark compact />
          <span class="text-sm font-medium text-muted-foreground">财务稽核工作台</span>
        </div>
        <div class="flex items-center gap-2">
          <span class="rounded-lg bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">模拟业务数据</span>
          <NuxtLink to="/auth?next=/finance" class="rounded-lg border border-border bg-background px-3 py-1.5 text-sm font-medium hover:bg-muted">切换演示账号</NuxtLink>
        </div>
      </div>
    </header>

    <main class="mx-auto grid w-full max-w-5xl gap-5 px-4 py-7 sm:px-8">
      <h1 class="text-2xl font-bold tracking-tight">财务审批</h1>

      <UiCard v-if="!queueError" as="section" aria-label="财务工作台概览" class="grid grid-cols-2 gap-px overflow-hidden bg-border md:grid-cols-4">
        <div class="bg-card px-4 py-3.5">
          <p class="text-xs text-muted-foreground">待审行程变更</p>
          <p class="mt-1 text-lg font-semibold tabular-nums" :class="stats.pendingChanges ? 'text-primary' : ''">{{ stats.pendingChanges }} 笔</p>
        </div>
        <div class="bg-card px-4 py-3.5">
          <p class="text-xs text-muted-foreground">待审 / 审核中报销</p>
          <p class="mt-1 text-lg font-semibold tabular-nums">{{ stats.submitted }} 笔</p>
        </div>
        <div class="bg-card px-4 py-3.5">
          <p class="text-xs text-muted-foreground">退回 / 补件复核</p>
          <p class="mt-1 text-lg font-semibold tabular-nums">{{ stats.resubmitted }} 笔</p>
        </div>
        <div class="bg-card px-4 py-3.5">
          <p class="text-xs text-muted-foreground">已通过归档</p>
          <p class="mt-1 text-lg font-semibold tabular-nums">{{ stats.approved }} 笔</p>
        </div>
      </UiCard>

      <UiCard v-if="!queueError" as="section" aria-label="报销审核队列" class="grid gap-3 overflow-hidden p-4 sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-semibold">报销审核队列</h2>
          <label class="flex items-center gap-2 text-sm">报销状态
            <select v-model="filter" class="min-h-10 rounded-lg border border-border bg-background px-2.5">
              <option value="">全部</option>
              <option v-for="item in (['submitted', 'in_review', 'returned', 'resubmitted', 'approved'] as const)" :key="item" :value="item">
                {{ reimbursementStatusLabels[item] }}
              </option>
            </select>
          </label>
        </div>
        <p v-if="reimbursementError" role="alert" class="text-sm text-muted-foreground">暂时无法读取报销审核队列。</p>
        <ul v-else-if="reimbursements?.length" class="divide-y divide-border border-t border-border">
          <li v-for="entry in reimbursements" :key="entry.id">
            <NuxtLink :to="`/finance/cases/${entry.id}`" class="flex min-h-14 flex-wrap items-center justify-between gap-3 py-3 hover:text-primary">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="font-semibold">{{ entry.tripTitle }}</p>
                  <span class="rounded bg-muted px-2 py-0.5 text-xs font-medium text-foreground">{{ reimbursementStatusLabels[entry.status] }}</span>
                </div>
                <p class="mt-0.5 text-xs text-muted-foreground tabular-nums">{{ entry.tripId }} · v{{ entry.version }} · 更新于 {{ shortDate(entry.updatedAt) }}</p>
              </div>
              <p class="flex items-center gap-2 text-sm tabular-nums">
                <strong>{{ money(entry.totalFen) }}</strong>
                <span class="inline-flex items-center gap-1 font-medium text-primary">查看报销单<ArrowRight class="size-3.5" aria-hidden="true" /></span>
              </p>
            </NuxtLink>
          </li>
        </ul>
        <p v-else class="text-sm text-muted-foreground">当前筛选下没有报销单。</p>
      </UiCard>

      <p v-if="message" role="status" class="text-sm text-[var(--success)]">{{ message }}</p>
      <p v-if="failure" role="alert" class="text-sm text-[var(--risk)]">{{ failure }}</p>
      <p v-if="queueError" role="alert" class="rounded-lg bg-card p-4">
        {{ errorStatus(queueError) === 403 ? '请使用有项目权限的财务账号。' : '暂时无法读取待审变更。' }}
      </p>
      <p v-else-if="!cases?.length" class="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">当前没有待审的行程变更。</p>
      <section v-else aria-label="待审行程变更" class="grid gap-3">
        <UiCard v-for="entry in cases" :key="entry.changeId" as="article" class="grid gap-3.5 px-4 py-4 sm:px-5">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="font-semibold">{{ entry.tripTitle }}</h2>
                <span v-if="entry.forceMajeure" class="rounded bg-[var(--coral-soft)] px-2 py-0.5 text-xs font-medium text-primary">不可抗力特批申请</span>
              </div>
              <p class="mt-0.5 text-xs text-muted-foreground">{{ entry.tripId }} · {{ entry.scenario }} · 返程 {{ entry.returnDate }}</p>
            </div>
            <p v-if="entry.excessFen" class="rounded bg-[#fef2f2] px-2 py-0.5 text-xs font-semibold text-[var(--risk)] tabular-nums">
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
            <p v-for="source in entry.sources" :key="source.anchorId" class="break-all text-xs text-muted-foreground">
              {{ source.title }} {{ source.versionLabel }} · {{ source.anchorId }}
            </p>
          </div>
          <div class="flex flex-wrap gap-2 border-t border-border pt-3">
            <UiButton class="min-h-11" :disabled="Boolean(processing)" @click="resolve(entry, 'approve')">批准行程变更</UiButton>
            <UiButton class="min-h-11" variant="outline" :disabled="Boolean(processing)" @click="resolve(entry, 'reject')">拒绝行程变更</UiButton>
          </div>
        </UiCard>
      </section>
    </main>
  </div>
</template>
