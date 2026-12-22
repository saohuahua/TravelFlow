import type { ApprovalProjection } from '@travelflow/shared/protocol';
import type { ReimbursementAction } from '@travelflow/shared/receipt';
import { errorStatus } from '~/lib/ui';

export function useReimbursementActions(refresh: () => Promise<void>) {
  const busy = ref(false);
  const failure = ref('');
  const keys = new Map<string, string>();

  async function write(path: string, body: object) {
    if (busy.value) return;
    busy.value = true;
    failure.value = '';
    const signature = JSON.stringify([path, body]);
    const key = keys.get(signature) ?? crypto.randomUUID();
    keys.set(signature, key);
    try {
      if (keys.size > 20) keys.delete(keys.keys().next().value!);
      await $fetch(path, { method: 'POST', headers: { 'Idempotency-Key': key }, body });
      await refresh();
      keys.delete(signature);
    } catch (error) {
      const response = error as { data?: { message?: string } };
      failure.value = typeof response.data?.message === 'string' ? response.data.message : '操作暂未完成，请重试。';
      const status = errorStatus(error);
      if (!status || [409, 410].includes(status)) await refresh().catch(() => {});
      if (status && status < 500) keys.delete(signature);
    } finally { busy.value = false; }
  }

  function propose(body: ReimbursementAction) {
    return write('/api/actions', body);
  }

  function resolve(action: ApprovalProjection, decision: 'approve' | 'reject') {
    return write(`/api/actions/${encodeURIComponent(action.actionId)}/resolve`, { decision, payloadHash: action.payloadHash });
  }

  return { busy, failure, write, propose, resolve };
}
