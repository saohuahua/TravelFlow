<script setup lang="ts">
import { AlertTriangle, ChevronDown, Circle, CircleCheck, CircleX, LoaderCircle } from 'lucide-vue-next';
import { CollapsibleContent, CollapsibleRoot, CollapsibleTrigger } from 'reka-ui';
import type { TripSteering } from '@travelflow/shared/trip';
import type { AgentUIBlock, DemoTrip } from '@travelflow/shared/protocol';
import { money } from '~/lib/ui';

const props = defineProps<{ preview?: { scenario: string; runId: string; revision: number }; block: AgentUIBlock; runId: string; canPropose?: boolean; canResolve?: boolean; pending?: boolean; trips?: DemoTrip[]; hotel?: 'A' | 'B'; stayQuestion?: string; level?: string; canSelectTrip?: boolean }>();
const emit = defineEmits<{ updated: []; adjust: [intent: TripSteering['intent']]; selectTrip: [option: { id: string; title: string }];
  reviewReceipt: [receipt: Extract<AgentUIBlock, { kind: 'receipt_review' }>['data']];
}>();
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
const retrievalLabel = { rule: '制度规则核验', live: '实时检索', mock: '本地模拟检索', local: '本地已核验条款' };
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
  <UiCard v-else-if="block.kind === 'trip_summary'" as="section" aria-label="行程概览" class="grid gap-2 px-4 py-3 text-sm">
    <h3 class="font-semibold">{{ block.data.title }}</h3>
    <p v-if="block.data.city || block.data.startDate" class="text-xs text-muted-foreground">
      {{ [block.data.city, block.data.startDate && block.data.endDate ? `${block.data.startDate} → ${block.data.endDate}` : ''].filter(Boolean).join(' · ') }}
    </p>
    <dl class="grid grid-cols-3 gap-2 tabular-nums">
      <div v-if="block.data.budgetFen !== undefined"><dt class="text-xs text-muted-foreground">批准预算</dt><dd class="font-medium">{{ money(block.data.budgetFen) }}</dd></div>
      <div v-if="block.data.estimatedFen !== undefined"><dt class="text-xs text-muted-foreground">预计费用</dt><dd class="font-medium">{{ money(block.data.estimatedFen) }}</dd></div>
      <div v-if="block.data.remainingFen !== undefined"><dt class="text-xs text-muted-foreground">行程剩余预算</dt><dd class="font-medium">{{ money(block.data.remainingFen) }}</dd></div>
    </dl>
    <NuxtLink v-if="block.data.action" :to="block.data.action.href" class="w-fit text-sm text-primary underline">{{ block.data.action.label }}</NuxtLink>
  </UiCard>
  <UiCard v-else-if="block.kind === 'progress_inbox'" as="section" aria-label="待办收件箱" class="grid gap-2 px-4 py-3 text-sm">
    <h3 class="font-semibold">我的待办</h3>
    <p v-if="!block.data.items.length" class="text-muted-foreground">当前暂无进度记录</p>
    <ul class="divide-y divide-border">
      <li v-for="item in block.data.items" :key="item.id" class="flex items-center justify-between gap-2 py-2">
        <div><p>{{ item.title }}</p><p v-if="item.next" class="text-xs text-muted-foreground">{{ item.next }}</p>
          <time v-if="item.at" :datetime="item.at" class="text-xs text-muted-foreground">{{ new Date(item.at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) }}</time></div>
        <NuxtLink v-if="item.href" :to="item.href" class="text-xs text-primary underline">{{ item.status }}</NuxtLink>
        <span v-else class="text-xs text-muted-foreground">{{ item.status }}</span>
      </li>
    </ul>
  </UiCard>
  <PlanOutline v-else-if="block.kind === 'plan_outline'" :title="block.data.title" :city="block.data.city"
    :start-date="block.data.startDate" :end-date="block.data.endDate" :items="block.data.items"
    :checks="block.data.checks" :tags="block.data.tags" />
  <TripImpact v-else-if="block.kind === 'trip_change_impact'" :impact="block.data" :run-id="runId" />
  <template v-else-if="block.kind === 'scenario_compare'">
    <TripScenarios :hotel="hotel" :scenarios="block.data.scenarios" :run-id="runId" :can-choose="Boolean(canPropose)"
      :pending="pending" @adjust="emit('adjust', $event)" @dirty="dirty = $event; selectedCalculationId = ''"
      :selected-id="selectedCalculationId" @select="selectedCalculationId = $event" />
    <TripPropose v-if="canPropose && !dirty && !pending" :key="block.revision" :scenarios="block.data.scenarios" :run-id="runId"
      :revision="block.revision" :selected-id="selectedCalculationId" @updated="emit('updated')" />
  </template>
  <CollapsibleRoot v-else-if="block.kind === 'policy_evidence' && block.id === 'trip-policy-evidence'" class="rounded-xl border border-border bg-muted/30 px-3.5 text-sm">
    <CollapsibleTrigger class="group flex min-h-11 w-full items-center justify-between gap-2 py-2.5 text-left font-medium">
      <span>查看制度依据（{{ block.data.refs.length }}）</span>
      <ChevronDown class="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
    </CollapsibleTrigger>
    <CollapsibleContent class="pb-3">
      <p v-if="block.data.retrievalSource" class="mb-1 text-xs text-muted-foreground">{{ retrievalLabel[block.data.retrievalSource] }}</p>
      <PolicyEvidence :sources="block.data.refs" :level="block.data.level" />
    </CollapsibleContent>
  </CollapsibleRoot>
  <template v-else-if="block.kind === 'policy_evidence'">
    <p v-if="block.data.retrievalSource" class="text-xs text-muted-foreground">{{ retrievalLabel[block.data.retrievalSource] }}</p>
    <PolicyEvidence :sources="block.data.refs" :level="block.data.level" />
    <CollapsibleRoot v-if="stayQuestion && /住宿|酒店/.test(stayQuestion)" class="rounded-xl border border-border px-3.5 text-sm">
      <CollapsibleTrigger class="group flex min-h-11 w-full items-center justify-between gap-2 py-2.5 text-left font-medium text-primary">
        <span>按个人标准试算住宿费用</span>
        <ChevronDown class="size-4 transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent class="pb-3">
        <PolicyStay :question="stayQuestion" :level="level" />
      </CollapsibleContent>
    </CollapsibleRoot>
  </template>
  <TripApproval v-else-if="block.kind === 'approval_action'" :action="block.data" :can-resolve="Boolean(canResolve)" @updated="emit('updated')" />
  <UiCard v-else-if="block.kind === 'receipt_review'" as="section" aria-label="凭证核对卡" class="grid gap-2 px-4 py-3 text-sm">
    <h3 class="font-semibold">核对 {{ block.data.attachmentIds.length }} 份凭证</h3>
    <p class="text-xs text-muted-foreground">添加时已提取 {{ block.data.countReady }} 份，待核对 {{ block.data.countNeedsReview }} 份。</p>
    <UiButton variant="outline" class="justify-self-start" @click="emit('reviewReceipt', block.data)">打开当前材料</UiButton>
  </UiCard>
  <ConciergeReviewCard v-else-if="block.kind === 'return_review'" :card="block.data" :follow-up-preview="block.data.followUpPreview" />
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
  <UiCard v-else-if="block.kind === 'error_recovery'" as="section" aria-label="恢复提示" class="flex flex-wrap items-start justify-between gap-3 border-[var(--risk)]/30 bg-[var(--risk-soft)] px-4 py-3 text-sm text-[var(--risk)]">
    <div class="flex items-start gap-2.5">
      <AlertTriangle class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div>
        <p class="font-medium">{{ block.data.message }}</p>
        <p class="mt-0.5 text-xs opacity-80">错误码：{{ block.data.code }}</p>
      </div>
    </div>
    <UiButton v-if="block.data.actions.includes('refresh') || block.data.actions.includes('retry')" size="sm" variant="outline" class="border-[var(--risk)]/30 bg-background text-foreground" @click="emit('updated')">
      刷新状态
    </UiButton>
  </UiCard>
  <AgentClarification v-else-if="block.kind === 'missing_information' && (canPropose || (canSelectTrip && block.data.fields.includes('trip')))"
    :fields="block.data.fields" :message="block.data.message" :pending="pending" :candidates="block.data.candidates"
    :new-session-required="block.data.newSessionRequired"
    @adjust="emit('adjust', $event)" @select-trip="emit('selectTrip', $event)" />
  <p v-else-if="block.kind === 'missing_information'" class="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
    {{ block.data.message }}
  </p>
  <p v-else class="rounded-xl bg-muted p-3 text-sm text-muted-foreground">当前无法显示这张卡片。</p>
</template>
