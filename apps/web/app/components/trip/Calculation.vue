<script setup lang="ts">
import { ArrowUpRight } from 'lucide-vue-next';
import type { TripCalculationView } from '@travelflow/shared/trip';
import { money, moneyChange } from '~/lib/ui';

const props = defineProps<{ runId: string; calculationId: string; label: string }>();
const open = ref(false);
const detail = shallowRef<TripCalculationView>();
const loading = ref(false);
const failed = ref(false);
const statuses = { within_limit: '新增住宿在制度限额内', exceeds_limit: '新增住宿超出制度限额', unverified: '部分住宿限额未核实' };

async function load() {
  if (detail.value || loading.value) return;
  loading.value = true;
  failed.value = false;
  try { detail.value = await $fetch<TripCalculationView>(
    `/api/runs/${encodeURIComponent(props.runId)}/calculations/${encodeURIComponent(props.calculationId)}`); }
  catch { failed.value = true; }
  finally { loading.value = false; }
}

watch(open, (value) => { if (value) void load(); });
</script>

<template>
  <UiAdaptivePanel v-model:open="open" title="试算明细" description="查看被冻结的行程、金额和制度依据">
    <template #trigger>
      <UiButton variant="ghost" class="justify-self-start px-2 text-primary">{{ label }}<ArrowUpRight aria-hidden="true" /></UiButton>
    </template>
    <p v-if="loading" role="status" class="text-sm text-muted-foreground">正在加载试算明细…</p>
    <div v-else-if="failed" role="alert" class="grid justify-items-start gap-2 text-sm">无法读取这份试算。<UiButton variant="outline" @click="load">重试</UiButton></div>
    <div v-else-if="detail" class="grid gap-4">
      <div><h3 class="text-lg font-semibold">{{ detail.title }}</h3><p class="text-sm text-muted-foreground">{{ detail.tripId }} · {{ detail.schedule.returnDate }} 返程</p></div>
      <UiComplianceMeter label="预算占用对照" :actual-fen="detail.totals.totalFen" :budget-fen="detail.totals.budgetFen" />
      <dl class="grid grid-cols-2 gap-2 border-y border-border py-3 text-sm tabular-nums">
        <dt>原行程预计</dt><dd class="text-right">{{ money(detail.totals.baselineFen) }}</dd>
        <dt>变更后预计</dt><dd class="text-right font-semibold">{{ money(detail.totals.totalFen) }}</dd>
        <dt>批准预算</dt><dd class="text-right">{{ money(detail.totals.budgetFen) }}</dd>
        <dt>项目月度可用余额</dt><dd class="text-right">{{ money(detail.totals.projectAvailableFen) }}</dd>
        <dt v-if="detail.totals.excessFen" class="text-[var(--risk)]">超批准预算</dt>
        <dd v-if="detail.totals.excessFen" class="text-right font-semibold text-[var(--risk)]">{{ money(detail.totals.excessFen) }}</dd>
      </dl>
      <dl class="divide-y text-sm tabular-nums" aria-label="变更费用拆解">
        <div v-for="line in detail.lines" :key="line.label" class="flex justify-between py-2">
          <dt>{{ line.label }}</dt><dd>{{ moneyChange(line.deltaFen) }} · 合计 {{ money(line.amountFen) }}</dd>
        </div>
      </dl>
      <TripDependencyGraph :recomputed-nodes="detail.recomputedNodes" :return-date="detail.schedule.returnDate"
        :transport-fen="detail.lines[0]?.amountFen" :hotel-fen="detail.lines[1]?.amountFen" :incidentals-fen="detail.lines[2]?.amountFen"
        :policy-status="detail.policy.status" :total-fen="detail.totals.totalFen" :excess-fen="detail.totals.excessFen" />
      <div class="grid gap-2 text-sm">
        <p>{{ statuses[detail.policy.status] }}</p>
        <NuxtLink v-for="source in detail.policy.sources" :key="source.anchorId"
          :to="{ path: '/policies', query: { version: source.versionId, anchor: source.anchorId } }"
          class="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-border px-3 font-medium hover:bg-muted" @click="open = false">
          {{ source.title }} {{ source.versionLabel }}<ArrowUpRight class="size-4" aria-hidden="true" />
        </NuxtLink>
      </div>
      <ul aria-label="试算依据" class="grid gap-1.5 text-xs text-muted-foreground">
        <li v-for="item in detail.evidence" :key="`${item.kind}-${item.label}`">{{ item.label }} · {{ item.version }}</li>
      </ul>
    </div>
  </UiAdaptivePanel>
</template>
