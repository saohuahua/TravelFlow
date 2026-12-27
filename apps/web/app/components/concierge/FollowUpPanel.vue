<script setup lang="ts">
import { CalendarClock, History, RefreshCw, Square } from 'lucide-vue-next';
import type { FollowUpDetail, ReviewCard, TaskSummary } from '@travelflow/shared/concierge';
import type { Identity } from '@travelflow/shared/protocol';
import { clearPendingCommand, pendingScope, savePendingCommand } from '~/lib/pending-commands';
import { errorPayload, errorStatus } from '~/lib/ui';

const props = defineProps<{
  tripId: string;
  tripVersion: number;
  endDate: string;
  review: ReviewCard;
}>();

const emit = defineEmits<{ changed: [] }>();
const identity = useState<Identity | null>('identity');
const commandKey = useCommandKey();
const scope = computed(() => pendingScope(identity.value?.tenantId, identity.value?.actorId));

const stateLabels: Record<TaskSummary['state'], string> = {
  scheduled: '等待检查',
  running: '检查中',
  waiting_user: '待你处理',
  waiting_event: '等待进度',
  retry_scheduled: '等待重试',
  blocked: '需要关注',
  completed: '已完结',
  cancelled: '已停止',
};

const detail = ref<FollowUpDetail | null>(null);
const loading = ref(false);
const busy = ref(false);
const error = ref('');
const message = ref('');
const showHistory = ref(false);
const confirmOpen = ref(false);

const activeTask = computed(() => detail.value?.task ?? props.review.task ?? null);
const enabled = computed(() => Boolean(props.review.conciergeEnabled));

const fmtTime = (iso?: string | null) => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
};

async function loadDetail(taskId: string) {
  loading.value = true;
  error.value = '';
  try {
    detail.value = await $fetch<FollowUpDetail>(`/api/follow-ups/${encodeURIComponent(taskId)}`);
  } catch (cause) {
    error.value = errorPayload(cause)?.message || '暂时无法读取跟进记录';
  } finally {
    loading.value = false;
  }
}

watch(() => `${props.review.task?.id ?? ''}:${props.review.task?.version ?? ''}:${props.review.task?.lastCheckedAt ?? ''}`, () => {
  const id = props.review.task?.id;
  if (id) void loadDetail(id);
  else detail.value = null;
}, { immediate: true });

async function enableFollowUp() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  message.value = '';
  const body = {
    kind: 'return_review' as const,
    expectedTripVersion: props.tripVersion,
    strategyVersion: 'return-review-v1',
  };
  const key = commandKey(['concierge.enable', props.tripId, body]);
  savePendingCommand(scope.value, { kind: 'action.create', key, resourceId: `followup:${props.tripId}` });
  try {
    const res = await $fetch<{ created: boolean; detail: FollowUpDetail }>(
      `/api/trips/${encodeURIComponent(props.tripId)}/follow-ups`,
      { method: 'POST', headers: { 'Idempotency-Key': key }, body },
    );
    clearPendingCommand(scope.value, 'action.create', `followup:${props.tripId}`);
    detail.value = res.detail;
    confirmOpen.value = false;
    message.value = res.created ? '已开启返程核票跟进。' : '已存在进行中的跟进任务，已为你打开当前状态。';
    emit('changed');
  } catch (cause) {
    const status = errorStatus(cause);
    if (status && status < 500) {
      clearPendingCommand(scope.value, 'action.create', `followup:${props.tripId}`);
      error.value = errorPayload(cause)?.message || '开启未通过校验，请刷新行程后重试。';
    } else {
      // Lost response or 5xx: keep locator and re-read authoritative state instead of assuming failure.
      message.value = '尚未确认开启响应，已刷新最新跟进状态。';
    }
    emit('changed');
  } finally {
    busy.value = false;
  }
}

async function recheckNow() {
  const task = activeTask.value;
  if (!task || busy.value) return;
  busy.value = true;
  error.value = '';
  message.value = '';
  const body = { expectedVersion: task.version };
  const key = commandKey(['concierge.recheck', task.id, body]);
  savePendingCommand(scope.value, { kind: 'action.resolve', key, resourceId: `recheck:${task.id}` });
  try {
    detail.value = await $fetch<FollowUpDetail>(`/api/follow-ups/${encodeURIComponent(task.id)}/recheck`, {
      method: 'POST', headers: { 'Idempotency-Key': key }, body,
    });
    clearPendingCommand(scope.value, 'action.resolve', `recheck:${task.id}`);
    message.value = '已完成一次最新核对。';
    emit('changed');
  } catch (cause) {
    const status = errorStatus(cause);
    if (status && status < 500) {
      clearPendingCommand(scope.value, 'action.resolve', `recheck:${task.id}`);
      error.value = errorPayload(cause)?.message || '重新检查未通过校验，请刷新查看最新状态。';
    } else {
      message.value = '尚未确认核对响应，已刷新最新记录。';
    }
    await loadDetail(task.id);
  } finally {
    busy.value = false;
  }
}

async function stopNow() {
  const task = activeTask.value;
  if (!task || busy.value) return;
  busy.value = true;
  error.value = '';
  message.value = '';
  const body = { expectedVersion: task.version };
  const key = commandKey(['concierge.stop', task.id, body]);
  savePendingCommand(scope.value, { kind: 'action.resolve', key, resourceId: `stop:${task.id}` });
  try {
    detail.value = await $fetch<FollowUpDetail>(`/api/follow-ups/${encodeURIComponent(task.id)}/stop`, {
      method: 'POST', headers: { 'Idempotency-Key': key }, body,
    });
    clearPendingCommand(scope.value, 'action.resolve', `stop:${task.id}`);
    message.value = '已停止本行程核票跟进，已有报销单和财务待办仍保留。';
    emit('changed');
  } catch (cause) {
    const status = errorStatus(cause);
    if (status && status < 500) {
      clearPendingCommand(scope.value, 'action.resolve', `stop:${task.id}`);
      error.value = errorPayload(cause)?.message || '停止跟进未通过校验，请刷新核实当前状态。';
    } else {
      message.value = '尚未确认停止响应，已刷新最新跟进状态。';
    }
    await loadDetail(task.id);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <UiCard as="section" aria-label="返程核票跟进" class="grid gap-3 p-4 text-xs sm:text-sm">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-1.5">
        <CalendarClock class="size-4 text-primary" aria-hidden="true" />
        <h2 class="text-sm font-semibold text-foreground">返程后帮我核票</h2>
      </div>
      <span v-if="activeTask" class="rounded px-2 py-0.5 text-[11px] font-semibold"
        :class="activeTask.state === 'waiting_user' ? 'bg-[var(--risk-soft)] text-[var(--risk)]' : activeTask.state === 'completed' ? 'bg-[var(--success-soft)] text-[var(--success)]' : activeTask.state === 'cancelled' ? 'bg-muted text-muted-foreground' : 'bg-[var(--coral-soft)] text-primary'">
        {{ stateLabels[activeTask.state] }}
      </span>
      <span v-else-if="!enabled" class="rounded bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">未启用后台调度</span>
    </div>

    <p v-if="!enabled && !activeTask" class="text-xs text-muted-foreground">
      当前环境未启用后台跟进任务（按 D6 开关控制）。你仍可直接使用上方即时核票和对话预览。
    </p>

    <template v-else-if="!activeTask">
      <p class="text-xs leading-relaxed text-muted-foreground">
        仅核对本行程的缺项材料、待确认费用与报销状态；不会自动保存草稿、送审或付款，随时可以停止。
      </p>
      <p v-if="review.dueAt" class="text-xs text-foreground tabular-nums">
        首次计划检查：{{ fmtTime(review.dueAt) }}（计划结束次日 09:00）
      </p>
      <UiButton size="sm" class="min-h-11 justify-self-start" :disabled="busy" @click="confirmOpen = true">开启返程核票跟进</UiButton>
    </template>

    <template v-else>
      <dl class="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/25 p-3 text-xs tabular-nums">
        <div>
          <dt class="text-muted-foreground">下次检查</dt>
          <dd class="mt-0.5 font-medium text-foreground">{{ activeTask.nextAt ? fmtTime(activeTask.nextAt) : '无计划' }}</dd>
        </div>
        <div>
          <dt class="text-muted-foreground">上次检查</dt>
          <dd class="mt-0.5 font-medium text-foreground">{{ fmtTime(activeTask.lastCheckedAt) }}</dd>
        </div>
        <div v-if="detail" class="col-span-2 border-t border-border pt-2 text-[11px] text-muted-foreground">
          范围：{{ detail.scopeSummary }}
        </div>
      </dl>

      <div class="flex flex-wrap gap-2">
        <UiButton v-if="activeTask.canStop && enabled" size="sm" variant="outline" class="min-h-11" :disabled="busy" @click="recheckNow">
          <RefreshCw class="size-3.5" :class="busy ? 'animate-spin' : ''" aria-hidden="true" />立即核对
        </UiButton>
        <UiButton v-if="activeTask.canStop" size="sm" variant="outline" class="min-h-11 text-[var(--risk)] border-[var(--risk)]/30" :disabled="busy" @click="stopNow">
          <Square class="size-3" aria-hidden="true" />停止跟进
        </UiButton>
        <UiButton v-else-if="enabled" size="sm" class="min-h-11" :disabled="busy" @click="confirmOpen = true">
          重新开启跟进
        </UiButton>
        <UiButton size="sm" variant="ghost" class="min-h-11 text-xs text-muted-foreground" @click="showHistory = !showHistory">
          <History class="size-3.5" aria-hidden="true" />{{ showHistory ? '收起记录' : `处理记录 (${detail?.attempts.length ?? 0})` }}
        </UiButton>
      </div>
      <p v-if="activeTask.canStop" class="text-[11px] text-muted-foreground">
        停止后不再自动检查，已有报销单和财务待办仍会保留。
      </p>

      <div v-if="showHistory" class="grid gap-2 border-t border-border pt-2.5 text-xs">
        <p v-if="loading" class="text-muted-foreground">正在读取处理记录…</p>
        <p v-else-if="!detail?.attempts.length" class="text-muted-foreground">暂无执行记录。</p>
        <ol v-else class="grid gap-1.5">
          <li v-for="att in detail.attempts" :key="att.attemptNo" class="rounded-lg border border-border bg-background p-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-semibold text-foreground">第 {{ att.attemptNo }} 次检查 · {{ att.trigger }}</span>
              <span class="font-mono text-[11px] text-muted-foreground">{{ fmtTime(att.startedAt) }}</span>
            </div>
            <p class="mt-0.5 text-foreground">{{ att.summary }}</p>
            <p class="mt-0.5 text-[11px] text-muted-foreground">
              下一步处理人：{{ att.nextOwnerLabel }}
              <template v-if="att.runId"> · 关联对话 {{ att.runId.slice(-8) }}</template>
            </p>
          </li>
        </ol>
      </div>
    </template>

    <UiAdaptivePanel
      v-if="enabled"
      v-model:open="confirmOpen"
      title="确认开启返程核票跟进"
      description="核对授权范围、检查时间与停止方式后再开启"
    >
      <div class="grid gap-3 text-xs sm:text-sm">
        <dl class="grid gap-2 rounded-lg border border-border bg-muted/25 p-3">
          <div class="flex justify-between gap-2"><dt class="text-muted-foreground">行程结束日</dt><dd class="font-medium tabular-nums">{{ endDate }}</dd></div>
          <div class="flex justify-between gap-2"><dt class="text-muted-foreground">首次检查时间</dt><dd class="font-medium tabular-nums">{{ fmtTime(review.dueAt) }}</dd></div>
          <div class="flex justify-between gap-2"><dt class="text-muted-foreground">提醒渠道</dt><dd class="font-medium">仅站内展示</dd></div>
          <div class="border-t border-border pt-2 text-muted-foreground">
            读取范围：仅限本人该行程的凭证缺项、待确认费用与报销状态。不会自动保存草稿、送审或付款。报销审批通过或主动停止后即结束。
          </div>
        </dl>
        <div class="flex flex-wrap justify-end gap-2">
          <UiButton variant="outline" class="min-h-11" :disabled="busy" @click="confirmOpen = false">暂不开启</UiButton>
          <UiButton class="min-h-11" :disabled="busy" @click="enableFollowUp">{{ busy ? '开启中…' : '确认开启跟进' }}</UiButton>
        </div>
      </div>
    </UiAdaptivePanel>

    <p v-if="message" role="status" class="rounded-lg bg-[var(--success-soft)] px-3 py-2 text-xs text-[var(--success)]">{{ message }}</p>
    <p v-if="error" role="alert" class="rounded-lg bg-[var(--risk-soft)] px-3 py-2 text-xs text-[var(--risk)]">{{ error }}</p>
  </UiCard>
</template>
