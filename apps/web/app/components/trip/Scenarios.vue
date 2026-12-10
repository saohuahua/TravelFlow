<script setup lang="ts">
import type { AgentUIBlock } from '@travelflow/shared/protocol';
import { money, moneyChange } from '~/lib/ui';

const props = defineProps<{
  scenarios: Extract<AgentUIBlock, { kind: 'scenario_compare' }>['data']['scenarios'];
  runId: string;
  canChoose?: boolean;
  selectedId?: string;
}>();
const emit = defineEmits<{ select: [calculationId: string] }>();

const insight = computed(() => {
  if (props.scenarios.length < 2) return '';
  const sorted = [...props.scenarios].sort((a, b) => a.totalFen - b.totalFen);
  const cheaper = sorted[0]!;
  const pricier = sorted.at(-1)!;
  const savings = pricier.totalFen - cheaper.totalFen;
  const allExceed = props.scenarios.every((item) => (item.excessFen ?? 0) > 0);
  const parts: string[] = [];
  if (savings > 0) parts.push(`${cheaper.label} 较 ${pricier.label} 节省 ${money(savings)}`);
  if (allExceed) parts.push('两方案均超批准预算，变更提交需财务审批');
  return parts.join(' · ');
});
</script>

<template>
  <section aria-label="方案对比" class="grid min-w-0 gap-3">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h3 class="text-sm font-semibold">方案对比</h3>
      <p v-if="insight" class="text-xs text-muted-foreground">{{ insight }}</p>
    </div>
    <div class="grid min-w-0 gap-3 min-[800px]:grid-cols-2">
      <UiCard v-for="scenario in scenarios" :key="scenario.draftId"
        class="flex min-w-0 flex-col justify-between gap-3 p-4 transition-colors sm:p-5"
        :class="selectedId === scenario.calculationId ? 'border-primary ring-1 ring-primary/30' : ''"
        :aria-label="scenario.label">
        <div>
          <div class="flex items-center justify-between gap-2">
            <h4 class="text-sm font-semibold">{{ scenario.label }}</h4>
            <span v-if="scenario.excessFen" class="rounded bg-[#fef2f2] px-2 py-0.5 text-[11px] font-medium text-[var(--risk)]">
              超预算 {{ money(scenario.excessFen) }}
            </span>
            <span v-else class="rounded bg-[#eaf7f2] px-2 py-0.5 text-[11px] font-medium text-[var(--success)]">
              预算内
            </span>
          </div>
          <div class="mt-2 flex items-baseline gap-2.5">
            <p class="text-2xl font-semibold tracking-tight tabular-nums">{{ money(scenario.totalFen) }}</p>
            <p v-if="scenario.deltaFen !== undefined" class="text-xs text-muted-foreground tabular-nums">较原方案 {{ moneyChange(scenario.deltaFen) }}</p>
          </div>
          <dl class="mt-3 divide-y divide-border border-t border-border text-sm tabular-nums">
            <div v-for="line in scenario.lines" :key="line.label" class="flex items-baseline justify-between gap-2 py-2">
              <dt class="text-muted-foreground">{{ line.label }}</dt>
              <dd class="text-right">
                <span v-if="line.deltaFen !== 0" class="mr-1.5 text-xs text-muted-foreground line-through">{{ money(line.amountFen - line.deltaFen) }}</span>
                <span class="font-medium">{{ money(line.amountFen) }}</span>
                <span v-if="line.deltaFen !== 0" class="ml-1.5 text-xs text-muted-foreground">({{ moneyChange(line.deltaFen) }})</span>
              </dd>
            </div>
          </dl>
          <p v-for="conflict in scenario.conflicts" :key="conflict" class="mt-2 text-xs text-[var(--risk)]">{{ conflict }}</p>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
          <TripCalculation :run-id="runId" :calculation-id="scenario.calculationId" :label="`查看${scenario.label}明细`" />
          <UiButton v-if="canChoose" type="button" variant="outline" class="h-9 min-h-9 px-3 text-xs"
            @click="emit('select', scenario.calculationId)">
            {{ selectedId === scenario.calculationId ? '已选定' : '选用此方案' }}
          </UiButton>
        </div>
      </UiCard>
    </div>
  </section>
</template>
