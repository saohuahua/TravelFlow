<script setup lang="ts">
import { BarChart3 } from 'lucide-vue-next';
import { receiptCategoryLabels } from '@travelflow/shared/receipt';
import { money } from '~/lib/ui';

interface AnalyticsData {
  totalCases: number;
  overCapCount: number;
  overCapRatePct: number;
  greenEligibleCount: number;
  randomAuditHoldCount: number;
  samplingHoldRatePct: number;
  categoryTotalsFen: Record<string, number>;
  projects: { projectId: string; budgetMonth: string; remainingFen: number; caseCount: number; totalFen: number; overCapCount: number }[];
  returnReasons: { code: string; label: string; count: number }[];
}

const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData('finance-analytics', () => request<AnalyticsData>('/api/finance/analytics'));

const categorySegments = computed(() => {
  const palette: Record<string, string> = { flight: '#222222', rail: '#595959', hotel: '#c52248', taxi: '#08785d', meal: '#875100' };
  return Object.entries(data.value?.categoryTotalsFen ?? {})
    .filter(([, val]) => val > 0)
    .map(([key, value]) => ({
      id: key,
      label: receiptCategoryLabels[key as keyof typeof receiptCategoryLabels] ?? key,
      value,
      color: palette[key] ?? '#222222',
    }));
});
</script>

<template>
  <UiCard as="section" aria-label="财务运营与退单看板" class="grid gap-3 p-4 sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <BarChart3 class="size-4 text-primary" aria-hidden="true" />
        <h2 class="text-sm font-semibold">消费、超标与退单分布看板</h2>
      </div>
      <UiButton size="sm" variant="ghost" @click="refresh()">刷新看板</UiButton>
    </div>

    <p v-if="error" role="alert" class="text-xs text-[var(--risk)]">看板数据暂不可用，请重试。</p>
    <template v-else-if="data">
      <dl class="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border text-xs tabular-nums sm:grid-cols-4">
        <div class="bg-card px-3 py-2.5"><dt class="text-muted-foreground">已报销单数</dt><dd class="mt-0.5 text-base font-bold">{{ data.totalCases }}</dd></div>
        <div class="bg-card px-3 py-2.5">
          <dt class="text-muted-foreground">超标频次/率</dt>
          <dd class="mt-0.5 text-base font-bold" :class="data.overCapCount ? 'text-[var(--risk)]' : ''">
            {{ data.totalCases ? `${data.overCapCount}（${data.overCapRatePct}%）` : '暂无样本' }}
          </dd>
        </div>
        <div class="bg-card px-3 py-2.5"><dt class="text-muted-foreground">绿灯合格单</dt><dd class="mt-0.5 text-base font-bold text-[var(--success)]">{{ data.totalCases ? data.greenEligibleCount : '暂无样本' }}</dd></div>
        <div class="bg-card px-3 py-2.5">
          <dt class="text-muted-foreground">随机抽检率</dt>
          <dd class="mt-0.5 text-base font-bold text-[var(--pending)]">
            {{ data.totalCases ? `${data.samplingHoldRatePct}%（${data.randomAuditHoldCount}）` : '暂无样本' }}
          </dd>
        </div>
      </dl>

      <div v-if="categorySegments.length" class="grid gap-1.5">
        <span class="micro-label">已核定类目占比</span>
        <VizSegmentedBar :segments="categorySegments" :format-value="money" label="已核定类目占比" />
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <div class="grid gap-1.5 text-xs">
          <span class="micro-label">结构化退单原因分布</span>
          <p v-if="!data.returnReasons.length" class="text-muted-foreground">暂无结构化退单批注记录。</p>
          <ul v-else class="grid gap-1">
            <li v-for="item in data.returnReasons" :key="item.code" class="flex items-center justify-between rounded border border-border bg-muted/30 px-2.5 py-1.5">
              <span>{{ item.label }}</span>
              <strong class="tabular-nums">{{ item.count }} 次</strong>
            </li>
          </ul>
        </div>

        <div class="grid gap-1.5 text-xs">
          <span class="micro-label">授权项目超标概览</span>
          <ul class="grid gap-1 tabular-nums">
            <li v-for="proj in data.projects" :key="proj.projectId + proj.budgetMonth" class="flex items-center justify-between rounded border border-border bg-muted/30 px-2.5 py-1.5">
              <span class="truncate">{{ proj.projectId }} · {{ proj.budgetMonth }}</span>
              <span>{{ proj.caseCount }} 单 / <strong :class="proj.overCapCount ? 'text-[var(--risk)]' : 'text-[var(--success)]'">超 {{ proj.overCapCount }}</strong></span>
            </li>
          </ul>
        </div>
      </div>
    </template>
  </UiCard>
</template>
