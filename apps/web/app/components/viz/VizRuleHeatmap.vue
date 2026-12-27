<script setup lang="ts">
import type { PolicyMatrixCell, PolicyMatrixRow } from '@travelflow/shared/policy';
import { money, moneyChange } from '~/lib/ui';

defineProps<{
  rows: PolicyMatrixRow[];
  showDiff: boolean;
  selectedCellId?: string;
}>();

const emit = defineEmits<{ select: [cell: PolicyMatrixCell, row: PolicyMatrixRow] }>();

function cellTone(cell: PolicyMatrixCell) {
  if (cell.v3Fen === null) return 'bg-muted/35';
  if (cell.v3Fen >= 60_000) return 'bg-[#fff3f5]/75';
  if (cell.v3Fen >= 45_000) return 'bg-[#fff8f8]/70';
  return 'bg-background';
}
</script>

<template>
  <div class="overflow-x-auto rounded-lg border border-border bg-card">
    <table class="w-full min-w-[36rem] border-collapse text-sm" aria-label="住宿与费用标准矩阵">
      <thead>
        <tr class="border-b border-border bg-muted/60 text-left text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          <th class="px-3.5 py-2.5">费用类目与城市适用</th>
          <th class="border-l border-border px-3.5 py-2.5">P3–P4 初级</th>
          <th class="border-l border-border px-3.5 py-2.5">P5–P6 骨干</th>
          <th class="border-l border-border px-3.5 py-2.5">P7–P8 资深/管理</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-border">
        <tr v-for="row in rows" :key="row.id">
          <td class="px-3.5 py-2.5">
            <div class="font-medium text-foreground">{{ row.label }}</div>
            <div class="text-[11px] text-muted-foreground">计量单位：/{{ row.unitLabel }}</div>
          </td>
          <td
            v-for="cell in row.cells"
            :key="cell.id"
            class="border-l border-border p-1.5 align-top"
            :class="cellTone(cell)"
          >
            <button
              type="button"
              class="flex w-full flex-col items-start gap-1 rounded-md border p-2 text-left transition-colors hover:bg-muted/60 focus-visible:border-ring focus-visible:outline-none"
              :class="selectedCellId === cell.id ? 'border-primary bg-[var(--coral-soft)]' : 'border-transparent'"
              @click="emit('select', cell, row)"
            >
              <div class="flex w-full items-baseline justify-between gap-2">
                <span class="font-semibold text-foreground tabular-nums">{{ cell.limitText }}</span>
                <span
                  v-if="cell.departmentScoped"
                  class="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
                >
                  部门特则
                </span>
              </div>
              <div v-if="showDiff && cell.diffFen !== null" class="flex items-center gap-1.5 text-[11px] tabular-nums">
                <span v-if="cell.v2Fen" class="text-muted-foreground line-through">V2 {{ money(cell.v2Fen) }}</span>
                <span
                  class="rounded px-1 py-0.2 font-medium"
                  :class="cell.diffFen > 0 ? 'bg-[#08785D]/10 text-[#08785D]' : 'bg-[var(--risk)]/10 text-[var(--risk)]'"
                >
                  {{ moneyChange(cell.diffFen) }}
                </span>
              </div>
              <span class="hidden font-mono text-[10px] text-muted-foreground sm:inline">{{ cell.anchorId }}</span>
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
