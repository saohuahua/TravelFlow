<script setup lang="ts">
import type { AgentUIBlock } from '@travelflow/shared/protocol';
import type { TripSteering } from '@travelflow/shared/trip';
import { money, moneyChange } from '~/lib/ui';

const props = defineProps<{
  scenarios: Extract<AgentUIBlock, { kind: 'scenario_compare' }>['data']['scenarios'];
  hotel?: 'A' | 'B';
  runId: string;
  canChoose?: boolean;
  pending?: boolean;
  selectedId?: string;
}>();
const emit = defineEmits<{ select: [calculationId: string]; adjust: [intent: TripSteering['intent']]; dirty: [value: boolean] }>();

const detailId = ref(props.scenarios.find(s => s.scenario === (props.hotel ?? 'B'))?.calculationId ?? props.scenarios[0]?.calculationId);
const edits = reactive<Record<string, boolean>>({});
const dirty = computed(() => Object.values(edits).some(Boolean));
watch(dirty, value => emit('dirty', value));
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
  <section aria-label="方案对比" class="@container grid min-w-0 gap-3">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h3 class="text-sm font-semibold">可选方案</h3>
      <p v-if="insight" class="text-xs font-medium text-muted-foreground">{{ insight }}</p>
    </div>
    <div class="scenario-grid grid min-w-0 gap-3">
      <UiCard v-for="scenario in scenarios" :key="scenario.draftId"
        class="scenario flex min-w-0 flex-col justify-between gap-3 p-4 transition-colors focus-visible:border-ring focus-visible:outline-none sm:p-5" :data-open="detailId === scenario.calculationId"
        :class="selectedId === scenario.calculationId ? 'border-primary' : ''"
        :aria-label="scenario.label" :data-hotel="scenario.scenario" tabindex="-1">
        <div>
          <div class="flex items-center justify-between gap-2">
            <h4 class="text-sm font-semibold">{{ scenario.label }}</h4>
            <span v-if="scenario.excessFen" class="rounded bg-[var(--risk-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--risk)]">
              超预算 {{ money(scenario.excessFen) }}
            </span>
            <span v-else class="rounded bg-[var(--success-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--success)]">
              预算内
            </span>
          </div>
          <div class="mt-2 flex items-baseline gap-2.5">
            <p :key="scenario.totalFen" class="delta-pulse rounded px-1 -mx-1 text-2xl font-semibold tracking-tight tabular-nums">{{ money(scenario.totalFen) }}</p>
            <p v-if="scenario.deltaFen !== undefined" class="text-xs text-muted-foreground tabular-nums">较原方案 {{ moneyChange(scenario.deltaFen) }}</p>
          </div>
          <button type="button" class="toggle hidden min-h-11 w-full items-center justify-between text-sm font-medium text-primary"
            :disabled="dirty && !edits[scenario.calculationId]" :aria-expanded="detailId === scenario.calculationId" @click="detailId = scenario.calculationId">
            {{ detailId === scenario.calculationId ? '当前明细' : '展开费用明细' }}
          </button>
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
        <TripQuote v-if="canChoose && scenario.scenario && scenario.nightFen !== undefined" :scenario="scenario.scenario"
          :night-fen="scenario.nightFen" :pending="pending || (dirty && !edits[scenario.calculationId])" @adjust="emit('adjust', $event)" @dirty="edits[scenario.calculationId] = $event" />
        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
          <TripCalculation :run-id="runId" :calculation-id="scenario.calculationId" :label="`查看${scenario.label}明细`" />
          <UiButton v-if="canChoose" type="button" :variant="selectedId === scenario.calculationId ? 'default' : 'outline'" class="min-h-11 px-3 text-sm" :disabled="dirty || pending"
            @click="emit('select', scenario.calculationId)">
            {{ selectedId === scenario.calculationId ? '已选定' : '选用此方案' }}
          </UiButton>
        </div>
      </UiCard>
    </div>
  </section>
</template>

<style scoped>
@container (max-width: 35.999rem) {
  .toggle { display: flex; }
  .scenario[data-open="false"] dl, .scenario[data-open="false"] > :not(:first-child) { display: none; }
}
@container (min-width: 36rem) {
  .scenario-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
