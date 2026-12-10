import type { ApprovalProjection } from '@travelflow/shared/protocol';
import type { ReimbursementAction } from '@travelflow/shared/receipt';
import { errorStatus } from '~/lib/ui';

export function useReimbursementActions(refresh: () => Promise<void>) {
  const busy = ref(false);
  const failure = ref('');

  async function write(path: string, body: object) {
    if (busy.value) return;
    busy.value = true;
    failure.value = '';
    try {
      await $fetch(path, { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() }, body });
      await refresh();
    } catch (error) {
      const response = error as { data?: { message?: string } };
      failure.value = typeof response.data?.message === 'string' ? response.data.message : '操作暂未完成，请重试。';
      if ([409, 410].includes(errorStatus(error) ?? 0)) await refresh();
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
