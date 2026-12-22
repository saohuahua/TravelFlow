<script setup lang="ts">
import { CheckCircle2, ChevronDown, ChevronRight, GitBranch, LoaderCircle, Search, Wrench, XCircle } from 'lucide-vue-next';
import type { RunSnapshot, RunTrajectoryView, TrajectoryStep } from '@travelflow/shared/protocol';
import { CollapsibleRoot, CollapsibleTrigger, CollapsibleContent } from 'reka-ui';
import { runErrorMessage } from '~/lib/ui';

const props = defineProps<{
  current: boolean;
  trajectory: RunTrajectoryView | null;
  runId: string;
  kind: 'travel' | 'policy';
  mode: RunSnapshot['mode'];
  status: RunSnapshot['status'];
  revision: number;
  toolCalls?: RunSnapshot['toolCalls'];
  retrievalStages?: RunSnapshot['retrievalStages'];
}>();

const expanded = ref(props.status === 'running');
const historical = shallowRef<RunTrajectoryView | null>(null);
const detail = computed(() => props.current ? props.trajectory : historical.value);
const loading = ref(false);
const manuallyToggled = ref(false);

async function fetchDetail() {
  if (props.current || loading.value) return;
  loading.value = true;
  try {
    historical.value = await $fetch<RunTrajectoryView>(`/api/runs/${encodeURIComponent(props.runId)}/trajectory`);
  } catch { /* Fall back to live snapshot tool/stage data. */ }
  finally { loading.value = false; }
}

watch([() => props.runId, () => props.revision, () => props.status], ([_id, _rev, status]) => {
  if (!manuallyToggled.value) expanded.value = status === 'running';
}, { immediate: true });

watch(expanded, (open) => {
  if (open && !detail.value) void fetchDetail();
});

const stageNames: Record<string, string> = {
  filter: '适用范围过滤', lexical: '词法检索', vector: '向量检索',
  fusion: '候选融合', rerank: '精排重排序', retry: '缺口补检', coverage: '证据覆盖判定',
};
const toolNames: Record<string, string> = {
  propose_trip_change: '差旅变更试算工具',
  read_trip: '读取差旅行程',
  search_policy: '查询差旅制度',
};
const modeText = computed(() => props.mode === 'live' ? 'Live' : props.mode === 'replay' ? 'Replay' : 'Mock');

const steps = computed<TrajectoryStep[]>(() => {
  if (detail.value?.steps.length) return detail.value.steps;
  if (props.kind === 'policy') {
    return (props.retrievalStages ?? []).map((item, idx) => ({
      id: `${props.runId}:stage:${idx}`,
      revision: item.revision,
      kind: 'retrieval' as const,
      label: stageNames[item.stage] ?? item.stage,
      status: item.errorCode ? 'failed' as const : 'succeeded' as const,
      startAt: item.startedAt ?? '',
      durationMs: null,
      count: item.count,
      errorCode: item.errorCode,
    }));
  }
  return (props.toolCalls ?? []).map((item) => ({
    id: `${props.runId}:tool:${item.toolCallId}:${item.revision}`,
    revision: item.revision,
    kind: 'tool' as const,
    label: toolNames[item.name] ?? item.name,
    status: item.status,
    startAt: item.startedAt ?? '',
    durationMs: item.startedAt && item.endedAt ? Math.max(0, Date.parse(item.endedAt) - Date.parse(item.startedAt)) : null,
    errorCode: item.errorCode,
  }));
});

const summary = computed(() => {
  const stepList = steps.value;
  if (props.status === 'running') return '正在执行已授权步骤…';
  if (props.kind === 'policy') {
    const firstCount = stepList.find((s) => s.count !== undefined)?.count;
    const lastCount = [...stepList].reverse().find((s) => s.count !== undefined)?.count;
    const funnel = firstCount !== undefined && lastCount !== undefined ? `候选 ${firstCount} → ${lastCount} 条` : `${stepList.length} 步检索`;
    return `执行轨迹 · ${funnel}`;
  }
  const nodesCount = detail.value?.recomputedNodes.length ?? 0;
  const toolCount = stepList.filter((s) => s.kind === 'tool').length;
  const parts = ['查看分析过程'];
  if (toolCount) parts.push(`${toolCount} 次工具调用`);
  if (nodesCount) parts.push(`重算 ${nodesCount}/6 节点`);
  if (detail.value?.evidenceCount) parts.push(`${detail.value.evidenceCount} 项证据`);
  return parts.join(' · ');
});
</script>

<template>
  <CollapsibleRoot v-if="steps.length" :open="expanded" class="rounded-xl border border-border bg-muted/35 text-xs"
    @update:open="expanded = $event; manuallyToggled = true">
    <CollapsibleTrigger as-child>
    <UiButton type="button" variant="ghost" size="sm" class="w-full justify-start px-3 py-2 text-left">
      <LoaderCircle v-if="status === 'running'" class="size-3.5 shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true" />
      <ChevronDown v-else-if="expanded" class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <ChevronRight v-else class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate font-medium text-foreground">{{ summary }}</span>
      <span v-if="status === 'succeeded'" class="text-[var(--success)]">已完成</span>
      <span v-if="revision > 1" class="rounded bg-[var(--coral-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-primary">第 {{ revision }} 版</span>
      <span class="rounded bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">{{ modeText }}</span>
    </UiButton>
    </CollapsibleTrigger>

    <CollapsibleContent class="border-t border-border px-3 py-2.5">
      <ol class="grid gap-1.5 border-l border-border pl-3">
        <li v-for="step in steps" :key="step.id" class="flex flex-wrap items-center justify-between gap-2 py-0.5">
          <div class="flex min-w-0 items-center gap-1.5">
            <LoaderCircle v-if="step.status === 'running'" class="size-3.5 shrink-0 text-primary motion-safe:animate-spin" aria-hidden="true" />
            <XCircle v-else-if="step.status === 'failed'" class="size-3.5 shrink-0 text-[var(--risk)]" aria-hidden="true" />
            <CheckCircle2 v-else class="size-3.5 shrink-0 text-[var(--success)]" aria-hidden="true" />
            <Wrench v-if="step.kind === 'tool'" class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Search v-else-if="step.kind === 'retrieval'" class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
            <GitBranch v-else-if="step.kind === 'steering'" class="size-3 shrink-0 text-primary" aria-hidden="true" />
            <span class="font-medium text-foreground">{{ step.label }}</span>
            <span v-if="step.revision > 1" class="text-[10px] text-muted-foreground">rev {{ step.revision }}</span>
            <span v-if="step.errorCode" class="text-[11px] text-[var(--risk)]">{{ runErrorMessage(step.errorCode) }}</span>
          </div>
          <div class="flex items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
            <span v-if="step.count !== undefined">{{ step.count }} 条</span>
            <span v-if="step.durationMs !== null">{{ step.durationMs }} ms</span>
          </div>
        </li>
      </ol>
      <div v-if="detail?.recomputedNodes.length" class="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-2 text-[11px] text-muted-foreground">
        <span>计算节点：</span>
        <span v-for="node in (['schedule', 'transport', 'hotel', 'incidentals', 'policy', 'budget'] as const)" :key="node"
          class="rounded px-1.5 py-0.5"
          :class="detail.recomputedNodes.includes(node) ? 'bg-[var(--coral-soft)] font-medium text-primary' : 'bg-muted text-muted-foreground'">
          {{ { schedule: '日程', transport: '交通', hotel: '酒店', incidentals: '杂费', policy: '制度', budget: '预算' }[node] }}
        </span>
        <span v-if="detail.contextCompressed" class="ml-auto rounded bg-muted px-1.5 py-0.5">上下文已压缩保护</span>
      </div>
    </CollapsibleContent>
  </CollapsibleRoot>
</template>
