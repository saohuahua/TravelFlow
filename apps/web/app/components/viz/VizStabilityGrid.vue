<script setup lang="ts">
import type { EvalAttemptRecord, EvalCaseReport, EvalFamily } from '@travelflow/shared/eval';

const props = defineProps<{
  cases: EvalCaseReport[];
  attempts?: EvalAttemptRecord[];
  selectedCaseId?: string;
}>();

const emit = defineEmits<{ select: [caseId: string] }>();

const familyMeta: { id: EvalFamily; label: string }[] = [
  { id: 'trip_change', label: '行程纠偏' },
  { id: 'receipt_audit', label: '凭证稽核' },
  { id: 'policy_rag', label: '制度 RAG' },
  { id: 'policy_sandbox', label: '规则沙盒' },
  { id: 'auth_recovery_write', label: '权限与恢复' },
];

const attemptsByCase = computed(() => {
  const map = new Map<string, EvalAttemptRecord[]>();
  for (const a of props.attempts ?? []) {
    const list = map.get(a.caseId) ?? [];
    list.push(a);
    map.set(a.caseId, list.sort((x, y) => x.trial - y.trial));
  }
  return map;
});

const grouped = computed(() =>
  familyMeta
    .map((meta) => {
      const items = props.cases.filter((c) => c.family === meta.id);
      const passed = items.filter((c) => c.pass).length;
      return {
        ...meta,
        items,
        passed,
        rate: items.length ? Math.round((passed / items.length) * 100) : 0,
      };
    })
    .filter((g) => g.items.length > 0),
);

const hoveredCase = ref<EvalCaseReport | null>(null);
</script>

<template>
  <div class="space-y-3" aria-label="用例通过矩阵">
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div class="flex flex-wrap items-center gap-3 text-muted-foreground">
        <span class="flex items-center gap-1"><span class="inline-block size-2.5 rounded-[2px] bg-[#08785D]" />通过</span>
        <span class="flex items-center gap-1"><span class="inline-block size-2.5 rounded-[2px] bg-[var(--risk)]" />失败</span>
        <span class="flex items-center gap-1"><span class="inline-block size-2.5 rounded-[2px] bg-[#875100]" />降级</span>
      </div>
      <span v-if="hoveredCase" class="font-mono text-[11px] text-foreground tabular-nums">
        {{ hoveredCase.caseId }} · {{ hoveredCase.split }} · {{ hoveredCase.latencyMs }}ms · {{ hoveredCase.inputTokens }} Token
      </span>
      <span v-else class="text-[11px] text-muted-foreground">点击方块查看用例详情</span>
    </div>

    <div class="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
      <div
        v-for="group in grouped"
        :key="group.id"
        class="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="flex min-w-36 items-center justify-between gap-3 text-xs sm:justify-start">
          <span class="font-medium text-foreground">{{ group.label }}</span>
          <span class="font-mono text-[11px] text-muted-foreground tabular-nums">{{ group.passed }}/{{ group.items.length }} ({{ group.rate }}%)</span>
        </div>
        <div class="flex flex-wrap gap-1">
          <button
            v-for="item in group.items"
            :key="item.caseId"
            type="button"
            class="group relative flex h-6 min-w-5 flex-col items-center justify-center rounded-[3px] border px-0.5 transition-all"
            :class="[
              selectedCaseId === item.caseId ? 'ring-2 ring-primary ring-offset-1' : 'border-transparent hover:scale-110',
              item.degraded
                ? 'bg-[#875100]/85 text-white'
                : item.pass
                  ? 'bg-[#08785D]/90 text-white'
                  : 'bg-[var(--risk)] text-white',
            ]"
            :aria-label="`${item.caseId} ${item.pass ? '通过' : '失败'}`"
            :title="`${item.caseId} (${item.split}) · ${item.pass ? '通过' : item.failureCategory ?? '失败'} · ${item.latencyMs}ms`"
            @mouseenter="hoveredCase = item"
            @mouseleave="hoveredCase = null"
            @click="emit('select', item.caseId)"
          >
            <span class="font-mono text-[9px] leading-none font-semibold tracking-tighter">{{ item.caseId.slice(-2) }}</span>
            <span v-if="attemptsByCase.get(item.caseId)?.length" class="mt-0.5 flex gap-[1.5px]">
              <span
                v-for="att in attemptsByCase.get(item.caseId)?.slice(0, 3)"
                :key="att.attemptId"
                class="size-[3px] rounded-full"
                :class="att.pass ? 'bg-white/95' : 'bg-[#ffd3d3]'"
              />
            </span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
