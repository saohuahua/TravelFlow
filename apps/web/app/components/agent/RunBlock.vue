<script setup lang="ts">
import { AlertTriangle, Circle, CircleCheck, CircleX, LoaderCircle } from 'lucide-vue-next';
import type { TripSteering } from '@travelflow/shared/trip';
import type { AgentUIBlock, DemoTrip } from '@travelflow/shared/protocol';

const props = defineProps<{ preview?: { scenario: string; runId: string; revision: number }; block: AgentUIBlock; runId: string; canPropose?: boolean; canResolve?: boolean; pending?: boolean; trips?: DemoTrip[]; hotel?: 'A' | 'B'; stayQuestion?: string; level?: string }>();
const emit = defineEmits<{ updated: []; adjust: [intent: TripSteering['intent']] }>();
const dirty = ref(false);
const selectedCalculationId = ref('');
watch(() => props.preview, async target => {
  const block = props.block;
  if (!target || target.runId !== props.runId || target.revision !== block.revision ||
      block.kind !== 'scenario_compare' || !props.canPropose || props.pending || dirty.value) return;
  const row = block.data.scenarios.find(s => s.scenario === target.scenario);
  if (!row) return;
  selectedCalculationId.value = '';
  await nextTick();
  selectedCalculationId.value = row.calculationId;
});
const labels = { pending: '待处理', running: '进行中', succeeded: '已完成', failed: '失败', skipped: '已跳过' };
</script>

<template>
  <UiCard v-if="block.kind === 'execution_progress'" as="div" aria-label="运行进度" class="grid gap-2 bg-muted px-3.5 py-3 text-sm">
    <div v-for="step in block.data.steps" :key="step.id" class="flex items-center gap-2">
      <LoaderCircle v-if="step.status === 'running'" class="size-4 motion-safe:animate-spin" aria-hidden="true" />
      <CircleCheck v-else-if="step.status === 'succeeded'" class="size-4 text-[var(--success)]" aria-hidden="true" />
      <CircleX v-else-if="step.status === 'failed'" class="size-4 text-[var(--risk)]" aria-hidden="true" />
      <Circle v-else class="size-4" aria-hidden="true" />
      <span>{{ step.label }}</span>
      <span class="ml-auto flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
        <span v-if="step.elapsedMs !== undefined">{{ step.elapsedMs }}ms</span>
        <span>{{ labels[step.status] }}</span>
      </span>
    </div>
  </UiCard>
  <TripImpact v-else-if="block.kind === 'trip_change_impact'" :impact="block.data" :run-id="runId" />
  <template v-else-if="block.kind === 'scenario_compare'">
    <TripScenarios :hotel="hotel" :scenarios="block.data.scenarios" :run-id="runId" :can-choose="Boolean(canPropose)"
      :pending="pending" @adjust="emit('adjust', $event)" @dirty="dirty = $event; selectedCalculationId = ''"
      :selected-id="selectedCalculationId" @select="selectedCalculationId = $event" />
    <TripPropose v-if="canPropose && !dirty && !pending" :key="block.revision" :scenarios="block.data.scenarios" :run-id="runId"
      :revision="block.revision" :selected-id="selectedCalculationId" @updated="emit('updated')" />
  </template>
  <details v-else-if="block.kind === 'policy_evidence' && block.id === 'trip-policy-evidence'" class="text-sm">
    <summary class="min-h-11 cursor-pointer py-3 font-medium">查看制度依据（{{ block.data.refs.length }}）</summary>
    <PolicyEvidence :sources="block.data.refs" :level="block.data.level" />
  </details>
  <template v-else-if="block.kind === 'policy_evidence'">
    <PolicyEvidence :sources="block.data.refs" :level="block.data.level" />
    <details v-if="stayQuestion && /住宿|酒店/.test(stayQuestion)" class="text-sm">
      <summary class="min-h-11 cursor-pointer py-3 text-primary">按个人标准试算住宿费用</summary>
      <PolicyStay :question="stayQuestion" :level="level" />
    </details>
  </template>
  <TripApproval v-else-if="block.kind === 'approval_action'" :action="block.data" :can-resolve="Boolean(canResolve)" @updated="emit('updated')" />
  <UiCard v-else-if="block.kind === 'receipt_timeline'" as="section" aria-label="凭证时间线" class="grid gap-2 px-4 py-3 text-sm">
    <h3 class="font-semibold">凭证时间线</h3>
    <ul class="divide-y divide-border">
      <li v-for="event in block.data.events" :key="event.id" class="py-2">
        <div class="flex items-center justify-between gap-2">
          <span class="font-medium">{{ event.label }}</span>
          <span class="text-xs text-muted-foreground tabular-nums">{{ event.at }}</span>
        </div>
        <p v-if="event.missing.length" class="mt-0.5 text-xs text-[var(--risk)]">缺件：{{ event.missing.join('、') }}</p>
      </li>
    </ul>
  </UiCard>
  <UiCard v-else-if="block.kind === 'error_recovery'" as="section" aria-label="恢复提示" class="flex items-start gap-2.5 border-[var(--risk)]/30 bg-[#fef2f2] px-4 py-3 text-sm text-[var(--risk)]">
    <AlertTriangle class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
    <div>
      <p class="font-medium">{{ block.data.message }}</p>
      <p class="mt-0.5 text-xs opacity-80">错误码：{{ block.data.code }}</p>
    </div>
  </UiCard>
  <AgentClarification v-else-if="block.kind === 'missing_information' && canPropose" :fields="block.data.fields"
    :message="block.data.message" :pending="pending" :trips="trips ?? []" @adjust="emit('adjust', $event)" />
  <p v-else-if="block.kind === 'missing_information'" class="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
    {{ block.data.message }}
  </p>
  <p v-else class="rounded-xl bg-muted p-3 text-sm text-muted-foreground">当前无法显示这张卡片。</p>
</template>
