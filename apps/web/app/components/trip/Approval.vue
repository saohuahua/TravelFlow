<script setup lang="ts">
import type { ApprovalProjection, Identity } from '@travelflow/shared/protocol';
import type { TripActionResolve } from '@travelflow/shared/trip';
import { clearPendingCommand, pendingScope, readPendingCommand, savePendingCommand } from '~/lib/pending-commands';
import { errorStatus } from '~/lib/ui';

const props = defineProps<{ action: ApprovalProjection; canResolve: boolean }>();
const emit = defineEmits<{ updated: [] }>();
const identity = useState<Identity | null>('identity');
const pending = ref(false);
const verifying = ref(false);
const error = ref('');
const notice = ref('');
const finance = computed(() => props.action.requiredCapability === 'trip.change.approve');
const labels = { pending: '待确认', applied: '已确认提交', rejected: '已拒绝', stale: '已失效', expired: '已过期' };
const title = computed(() => finance.value ? '财务审批' : '员工提交确认');
const statusLabel = computed(() => {
  if (expired.value && props.action.status === 'pending') return '已过期';
  if (finance.value && props.action.status === 'pending') return '待财务批准';
  if (finance.value && props.action.status === 'applied') return '已批准';
  return labels[props.action.status];
});
const scope = computed(() => pendingScope(identity.value?.tenantId, identity.value?.actorId));

const commandKey = useCommandKey();
const expired = ref(false);
let timer: ReturnType<typeof setTimeout>;
let hadUncertainRef = ref(false);

function reconcilePendingRef() {
  const refEntry = readPendingCommand(scope.value, 'action.resolve', props.action.actionId);
  if (!refEntry) {
    hadUncertainRef.value = false;
    return;
  }
  if (props.action.status !== 'pending') {
    // Invariant: server-committed state is authoritative. Report current status without claiming
    // this tab alone caused the transition; keep locator until user acknowledges or TTL expires
    // so a refresh right after a lost response still displays the verified outcome.
    hadUncertainRef.value = false;
    verifying.value = false;
    error.value = '';
    notice.value = `已核实最新状态：${statusLabel.value}（同一动作不会重复生效）。`;
  } else {
    hadUncertainRef.value = true;
    verifying.value = false;
    notice.value = '尚未确认上次操作是否已生效，请先核实当前状态。';
  }
}

function dismissNotice() {
  clearPendingCommand(scope.value, 'action.resolve', props.action.actionId);
  hadUncertainRef.value = false;
  notice.value = '';
}

watch([() => props.action.actionId, () => props.action.status, scope], reconcilePendingRef, { immediate: true });

onMounted(() => {
  function check() {
    const remaining = Date.parse(props.action.expiresAt) - Date.now();
    expired.value = remaining <= 0;
    if (remaining > 0) timer = setTimeout(check, Math.min(remaining, 2_000_000_000));
  }
  check();
});
onScopeDispose(() => clearTimeout(timer));

function verifyOnly() {
  verifying.value = true;
  error.value = '';
  notice.value = '正在核实结果…';
  emit('updated');
}

async function resolve(decision: TripActionResolve['decision']) {
  if (expired.value || pending.value || props.action.status !== 'pending' || !props.canResolve || finance.value) return;
  pending.value = true;
  verifying.value = false;
  error.value = '';
  notice.value = '';
  const key = commandKey([props.action.actionId, props.action.payloadHash, decision]);
  savePendingCommand(scope.value, {
    kind: 'action.resolve',
    key,
    resourceId: props.action.actionId,
    previousStatus: props.action.status,
    decision,
  });
  try {
    await $fetch(`/api/actions/${encodeURIComponent(props.action.actionId)}/resolve`, {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: { decision, payloadHash: props.action.payloadHash },
    });
    clearPendingCommand(scope.value, 'action.resolve', props.action.actionId);
    hadUncertainRef.value = false;
    emit('updated');
  } catch (cause) {
    const status = errorStatus(cause);
    if (status === 409 || status === 410) {
      clearPendingCommand(scope.value, 'action.resolve', props.action.actionId);
      hadUncertainRef.value = false;
      emit('updated');
    } else if (status && status < 500) {
      clearPendingCommand(scope.value, 'action.resolve', props.action.actionId);
      hadUncertainRef.value = false;
      error.value = '确认未通过校验，请核对后重试。';
    } else {
      // Response lost or 5xx: keep locator, verify via read-only snapshot refresh instead of re-POSTing.
      hadUncertainRef.value = true;
      verifying.value = true;
      notice.value = '正在核实结果…';
      emit('updated');
    }
  } finally { pending.value = false; }
}
</script>

<template>
  <UiCard as="section" :aria-label="title" :data-approval-action="action.actionId" class="grid gap-2 px-4 py-3 text-sm">
    <div class="flex items-center justify-between gap-2">
      <h3 class="font-semibold">{{ title }}</h3>
      <span class="rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
        {{ statusLabel }}
      </span>
    </div>
    <p class="text-muted-foreground">{{ action.summary }}</p>
    <p v-if="action.status === 'stale' || action.status === 'expired'" class="text-[var(--risk)]">请重新试算后提交。</p>
    <div v-if="notice" role="status" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
      <span>{{ notice }}</span>
      <div class="flex flex-wrap gap-1.5">
        <UiButton v-if="hadUncertainRef && action.status === 'pending'" size="sm" variant="outline" :disabled="verifying" @click="verifyOnly">重新核实</UiButton>
        <UiButton v-if="action.status !== 'pending'" size="sm" variant="ghost" @click="dismissNotice">知道了</UiButton>
      </div>
    </div>
    <div v-if="canResolve && !expired && !finance && action.status === 'pending'" class="flex flex-wrap gap-2">
      <UiButton class="min-h-11" :disabled="pending || verifying" @click="resolve('approve')">确认提交变更</UiButton>
      <UiButton class="min-h-11" variant="outline" :disabled="pending || verifying" @click="resolve('reject')">放弃本次提交</UiButton>
    </div>
    <UiButton v-if="canResolve && expired && action.status === 'pending'" variant="outline" @click="emit('updated')">查看最新方案</UiButton>
    <p v-if="error" role="alert" class="text-[var(--risk)]">{{ error }}</p>
  </UiCard>
</template>
