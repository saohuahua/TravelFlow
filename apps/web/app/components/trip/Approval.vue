<script setup lang="ts">
import type { ApprovalProjection } from '@travelflow/shared/protocol';
import type { TripActionResolve } from '@travelflow/shared/trip';
import { errorStatus } from '~/lib/ui';

const props = defineProps<{ action: ApprovalProjection; canResolve: boolean }>();
const emit = defineEmits<{ updated: [] }>();
const pending = ref(false);
const error = ref('');
const finance = computed(() => props.action.requiredCapability === 'trip.change.approve');
const labels = { pending: '待确认', applied: '已确认提交', rejected: '已拒绝', stale: '已失效', expired: '已过期' };
const title = computed(() => finance.value ? '财务审批' : '员工提交确认');

const commandKey = useCommandKey();
const expired = ref(false);
let timer: ReturnType<typeof setTimeout>;
onMounted(() => {
  function check() {
    const remaining = Date.parse(props.action.expiresAt) - Date.now();
    expired.value = remaining <= 0;
    if (remaining > 0) timer = setTimeout(check, Math.min(remaining, 2_000_000_000));
  }
  check();
});
onScopeDispose(() => clearTimeout(timer));
async function resolve(decision: TripActionResolve['decision']) {
  if (expired.value || pending.value || props.action.status !== 'pending' || !props.canResolve || finance.value) return;
  pending.value = true;
  error.value = '';
  try {
    await $fetch(`/api/actions/${encodeURIComponent(props.action.actionId)}/resolve`, { method: 'POST',
      headers: { 'Idempotency-Key': commandKey([props.action.actionId, props.action.payloadHash, decision]) }, body: { decision, payloadHash: props.action.payloadHash } });
    emit('updated');
  } catch (cause) {
    const status = errorStatus(cause);
    if (status === 409 || status === 410) emit('updated');
    else error.value = '确认暂未完成，请重试。';
  } finally { pending.value = false; }
}
</script>

<template>
  <UiCard as="section" :aria-label="title" class="grid gap-2 px-4 py-3 text-sm">
    <div class="flex items-center justify-between gap-2">
      <h3 class="font-semibold">{{ title }}</h3>
      <span class="rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
        {{ expired && action.status === 'pending' ? '已过期' : finance && action.status === 'pending' ? '待财务批准' : finance && action.status === 'applied' ? '已批准' : labels[action.status] }}
      </span>
    </div>
    <p class="text-muted-foreground">{{ action.summary }}</p>
    <p v-if="action.status === 'stale' || action.status === 'expired'" class="text-[var(--risk)]">请重新试算后提交。</p>
    <div v-if="canResolve && !expired && !finance && action.status === 'pending'" class="flex flex-wrap gap-2">
      <UiButton class="min-h-11" :disabled="pending" @click="resolve('approve')">确认提交变更</UiButton>
      <UiButton class="min-h-11" variant="outline" :disabled="pending" @click="resolve('reject')">放弃本次提交</UiButton>
    </div>
    <UiButton v-if="canResolve && expired && action.status === 'pending'" variant="outline" @click="emit('updated')">查看最新方案</UiButton>
    <p v-if="error" role="alert" class="text-[var(--risk)]">{{ error }}</p>
  </UiCard>
</template>
