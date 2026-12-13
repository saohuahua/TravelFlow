<script setup lang="ts">
import type { ReceiptPrecheck } from '@travelflow/shared/receipt';
import { money, moneyChange } from '~/lib/ui';

const props = defineProps<{ ledger: ReceiptPrecheck; finance?: boolean; frozen?: boolean }>();
const report = computed(() => props.ledger.reconciliation);
const labels = { transportFen: '交通', hotelFen: '住宿', incidentalsFen: '杂费', unallocated: '未分配' };
const states = { missing: '暂无凭证', conflict: '需核对', ambiguous: '需人工归类', grouped: '按类别汇总' };
const amount = (fen: number | null) => fen === null ? '—' : money(fen);
const eventById = computed(() => new Map(props.ledger.events.map(e => [e.id,e])));
function focusEvent(id: string) {
  const node = document.getElementById('expense-' + id);
  node?.focus();
  node?.scrollIntoView({ block: 'center' });
}
</script>

<template>
  <section v-if="report" aria-label="费用对账" class="grid min-w-0 gap-3 rounded-xl border bg-background p-3 text-sm tabular-nums">
    <h3 class="font-semibold">费用对账 · {{ finance ? '提交快照' : frozen ? '批准快照' : '只读' }}</h3>
    <div class="grid grid-cols-3 gap-1">
      <div v-for="(value,key) in { 原计划: report.baselineFen, 批准方案: report.approvedFen, 已核实际: report.actualFen }" :key="key" class="grid gap-1">
        <span class="text-xs text-muted-foreground">{{ key }}</span>
        <strong class="break-all">{{ value === null ? (key === '原计划' ? '未留存' : key === '批准方案' ? '未确认' : '待核对') : money(value) }}</strong>
      </div>
    </div>
    <div class="grid gap-1 text-xs leading-5">
      <p v-if="report.ambiguous">批准版本不连续或不唯一，请人工核对。</p>
      <p v-if="report.pending">存在待批变更，未计入批准方案。</p>
      <p v-if="report.changeFen !== null">已批准变动 {{ moneyChange(report.changeFen) }}</p>
      <p v-if="report.partial">仅列已核对部分。仍有缺件、冲突或未归类凭证，暂不计算总差额。</p>
      <p v-else-if="report.deltaFen !== null">已核实际较批准方案 {{ moneyChange(report.deltaFen) }}</p>
      <p class="text-muted-foreground">预检可报 {{ money(ledger.totalFen) }} · 费用差异不改变可报金额</p>
    </div>
    <details>
      <summary class="min-h-10 cursor-pointer py-2 text-primary">分类、凭证与批准依据</summary>
      <div v-for="line in report.lines" :key="line.category" class="grid gap-1 border-t py-3 text-xs">
        <div class="flex flex-wrap justify-between gap-1"><strong>{{ labels[line.category] }} · {{ states[line.status] }}</strong>
          <span v-if="line.deltaFen !== null">较批准 {{ moneyChange(line.deltaFen) }}</span>
        </div>
        <p>计划 {{ amount(line.baselineFen) }} · 批准 {{ amount(line.approvedFen) }}</p>
        <p>实际 {{ amount(line.actualFen) }} · 可报 {{ amount(line.eligibleFen) }} · {{ line.evidenceIds.length }} 份凭证</p>
        <p v-if="frozen" class="break-all">{{ ledger.attachments.filter(a => line.evidenceIds.includes(a.id)).map(a => a.name).join('、') }}</p>
        <button v-for="id in frozen ? [] : line.eventIds" :key="id" class="min-h-9 text-left text-primary" @click="focusEvent(id)">
          查看 {{ eventById.get(id)?.date ?? '待核日期' }} 费用及依据 →
        </button>
      </div>
      <p class="text-xs text-muted-foreground">分类汇总不代表逐笔匹配。打车、餐费单列，未推定属于原杂费。</p>
      <div v-for="step in report.chain" :key="step.calculationId" class="mt-3 grid gap-1 border-t pt-3 text-xs">
        <strong>行程 v{{ step.tripVersion }} → v{{ step.tripVersion + 1 }} · {{ step.scenario }} · {{ money(step.totalFen) }}</strong>
        <p v-if="step.alternativeFen !== undefined">当时另一方案估算 {{ money(step.alternativeFen) }}，仅作历史比较。</p>
        <TripCalculation v-if="!finance" :run-id="step.runId" :calculation-id="step.calculationId" label="查看批准计算依据" />
        <p v-else class="break-all">计算编号 {{ step.calculationId }}</p>
      </div>
    </details>
  </section>
</template>
