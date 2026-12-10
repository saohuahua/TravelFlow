<script setup lang="ts">
import type { FinanceTripCase, TripActionResolve } from '@travelflow/shared/trip';
import { reimbursementStatusLabels, type ReimbursementStatus, type ReimbursementSummary } from '@travelflow/shared/receipt';
import { errorStatus, money } from '~/lib/ui';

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
  <main class="mx-auto grid w-full max-w-4xl gap-5 px-4 py-8 sm:px-8">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <BrandMark compact />
        <h1 class="mt-3 text-2xl font-semibold">财务审批</h1>
      </div>
      <NuxtLink to="/auth?next=/finance" class="rounded-md border border-border px-3 py-2 text-sm">切换演示账号</NuxtLink>
    </header>
    <UiCard v-if="!queueError" as="section" aria-label="报销审核队列" class="grid gap-3 px-4 py-4 sm:px-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-semibold">报销审核队列</h2>
        <label class="flex items-center gap-2 text-sm">报销状态
          <select v-model="filter" class="min-h-11 rounded-md border border-border bg-background px-2">
            <option value="">全部</option>
            <option v-for="item in (['submitted', 'in_review', 'returned', 'resubmitted', 'approved'] as const)" :key="item" :value="item">
              {{ reimbursementStatusLabels[item] }}
            </option>
          </select>
        </label>
      </div>
      <p v-if="reimbursementError" role="alert" class="text-sm text-muted-foreground">暂时无法读取报销审核队列。</p>
      <ul v-else-if="reimbursements?.length" class="divide-y divide-border">
        <li v-for="entry in reimbursements" :key="entry.id">
          <NuxtLink :to="`/finance/cases/${entry.id}`" class="flex min-h-14 flex-wrap items-center justify-between gap-3 py-2 hover:text-primary">
            <div>
              <p class="font-medium">{{ entry.tripTitle }}</p>
              <p class="text-xs text-muted-foreground">{{ entry.tripId }} · {{ reimbursementStatusLabels[entry.status] }}</p>
            </div>
            <p class="text-sm">{{ money(entry.totalFen) }} <span class="ml-2 font-medium text-primary">查看报销单</span></p>
          </NuxtLink>
        </li>
      </ul>
      <p v-else class="text-sm text-muted-foreground">当前筛选下没有报销单。</p>
    </UiCard>
    <p v-if="message" role="status" class="text-sm text-[var(--success)]">{{ message }}</p>
    <p v-if="failure" role="alert" class="text-sm text-[var(--risk)]">{{ failure }}</p>
    <p v-if="queueError" role="alert" class="rounded-lg bg-muted p-4">
      {{ errorStatus(queueError) === 403 ? '请使用有项目权限的财务账号。' : '暂时无法读取待审变更。' }}
    </p>
    <p v-else-if="!cases?.length" class="rounded-lg bg-muted p-4">当前没有待审的行程变更。</p>
    <section v-else aria-label="待审行程变更" class="grid gap-3">
      <UiCard v-for="entry in cases" :key="entry.changeId" as="article" class="grid gap-3 px-4 py-4 sm:px-5">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 class="font-semibold">{{ entry.tripTitle }}</h2>
            <p class="text-sm text-muted-foreground">{{ entry.tripId }} · {{ entry.scenario }} · 返程 {{ entry.returnDate }}</p>
          </div>
          <p v-if="entry.excessFen" class="text-sm font-medium text-[var(--risk)]">超预算 {{ money(entry.excessFen) }}</p>
        </div>
        <dl class="grid grid-cols-3 gap-2 text-sm">
          <div><dt class="text-muted-foreground">原估算</dt><dd>{{ money(entry.baselineFen) }}</dd></div>
          <div><dt class="text-muted-foreground">新估算</dt><dd>{{ money(entry.totalFen) }}</dd></div>
          <div><dt class="text-muted-foreground">新增占用</dt><dd>{{ money(entry.deltaFen) }}</dd></div>
        </dl>
        <div class="grid gap-1 text-sm">
          <p v-if="entry.forceMajeure" class="font-medium">不可抗力特批申请</p>
          <p class="break-words">{{ entry.reason }}</p>
          <p class="text-muted-foreground">已关联 {{ entry.evidenceIds.length }} 条试算证据</p>
          <p v-for="source in entry.sources" :key="source.anchorId" class="break-all text-muted-foreground">
            {{ source.title }} {{ source.versionLabel }} · {{ source.anchorId }}
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          <UiButton class="min-h-11" :disabled="Boolean(processing)" @click="resolve(entry, 'approve')">批准行程变更</UiButton>
          <UiButton class="min-h-11" variant="outline" :disabled="Boolean(processing)" @click="resolve(entry, 'reject')">拒绝行程变更</UiButton>
        </div>
      </UiCard>
    </section>
  </main>
</template>
