<script setup lang="ts">
import { CalendarDays, Info } from 'lucide-vue-next';
import type { AgentUIBlock } from '@travelflow/shared/protocol';
import { money, moneyChange } from '~/lib/ui';

defineProps<{ impact: Extract<AgentUIBlock, { kind: 'trip_change_impact' }>['data']; runId: string }>();
</script>

<template>
  <UiCard class="min-w-0 overflow-hidden" aria-label="变更影响">
    <div class="grid gap-3 p-4 sm:p-5">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-sm font-semibold">变更影响</h3>
        <span class="rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">A · 原酒店基准</span>
      </div>
      <div v-if="impact.schedule" class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <CalendarDays class="size-4 shrink-0" aria-hidden="true" />
        <span class="tabular-nums">返程 {{ impact.schedule.oldReturnDate }} → {{ impact.schedule.returnDate }}</span>
        <span class="rounded bg-muted px-2 py-0.5 text-xs">多住 {{ impact.schedule.extraNights }} 晚</span>
      </div>
      <details>
        <summary class="min-h-11 cursor-pointer py-3 text-sm font-medium">日期变化与原酒店费用</summary>
        <p v-if="impact.schedule" class="mb-2 text-sm">会议 {{ impact.schedule.meetingDate }} · 返程 {{ impact.schedule.returnDate }}</p>
      <dl class="divide-y divide-border border-t border-border text-sm tabular-nums">
        <div v-for="line in impact.lines" :key="line.label" class="flex items-baseline justify-between gap-2 py-2">
          <dt class="text-muted-foreground">{{ line.label }}</dt>
          <dd class="text-right">
            <span class="text-xs text-muted-foreground line-through">{{ money(line.amountFen - line.deltaFen) }}</span>
            <span class="mx-1 text-xs text-muted-foreground">→</span>
            <span class="font-medium">{{ money(line.amountFen) }}</span>
            <span class="ml-1.5 text-xs text-primary">({{ moneyChange(line.deltaFen) }})</span>
          </dd>
        </div>
        <div class="flex items-baseline justify-between gap-2 pt-2.5 font-semibold">
          <dt>试算合计 / 批准预算</dt>
          <dd>{{ money(impact.totalFen) }} <span class="font-normal text-muted-foreground">/ {{ money(impact.budgetFen) }}</span></dd>
        </div>
      </dl>
      <UiComplianceMeter :actual-fen="impact.totalFen" :budget-fen="impact.budgetFen" compact />
      </details>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 px-4 py-2 sm:px-5">
      <p v-if="impact.excessFen > 0" class="flex items-center gap-1.5 text-sm font-medium text-[var(--risk)] tabular-nums">
        <Info class="size-4 shrink-0" aria-hidden="true" />超批准预算 {{ money(impact.excessFen) }}
      </p>
      <p v-else class="text-sm text-muted-foreground">在批准预算内</p>
      <TripCalculation :run-id="runId" :calculation-id="impact.calculationId" label="查看变更明细" />
    </div>
  </UiCard>
</template>
