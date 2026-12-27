import type { ApprovalProjection, Identity } from '@travelflow/shared/protocol';
import type { ReimbursementAction } from '@travelflow/shared/receipt';
import {
  clearPendingCommand,
  pendingScope,
  readPendingCommand,
  savePendingCommand,
  type PendingCommandKind,
} from '~/lib/pending-commands';
import { errorStatus } from '~/lib/ui';

interface ScopeSource {
  tenantId?: string | null;
  actorId?: string | null;
}

export function useReimbursementActions(
  refresh: () => Promise<void>,
  options: { scope?: () => ScopeSource | null | undefined; resourceId?: () => string | null | undefined } = {},
) {
  const identity = useState<Identity | null>('identity');
  const busy = ref(false);
  const verifying = ref(false);
  const failure = ref('');
  const notice = ref('');
  const hasUnconfirmed = ref(false);
  const keys = new Map<string, string>();
  let lastLocator: { kind: PendingCommandKind; resourceId: string } | undefined;

  const activeScope = () => {
    const source = options.scope?.() ?? identity.value;
    return pendingScope(source?.tenantId, source?.actorId);
  };

  function checkPending(kind: PendingCommandKind, resourceId?: string | null, settled = false, settledLabel?: string) {
    const id = resourceId ?? options.resourceId?.() ?? '';
    if (!id) return;
    const found = readPendingCommand(activeScope(), kind, id);
    if (!found) return;
    lastLocator = { kind, resourceId: id };
    if (settled) {
      // Keep locator until user acknowledges or TTL expires so an immediate refresh still shows verification.
      hasUnconfirmed.value = false;
      notice.value = settledLabel
        ? `已核实最新状态：${settledLabel}（同一操作不会重复生效）。`
        : '已核实最新单据状态（同一操作不会重复生效）。';
    } else {
      hasUnconfirmed.value = true;
      notice.value = '尚未确认上次操作是否已生效，请先核实当前状态。';
    }
  }

  async function verify() {
    if (verifying.value) return;
    verifying.value = true;
    failure.value = '';
    notice.value = '正在核实结果…';
    try {
      await refresh();
      if (lastLocator) {
        notice.value = '已刷新最新单据状态。如仍无法确认上次提交归因，请核对上方记录。';
      } else {
        notice.value = '';
      }
    } catch {
      notice.value = '暂时无法核实最新状态，请稍后重试。';
    } finally {
      verifying.value = false;
    }
  }

  function clearNotice() {
    if (lastLocator) clearPendingCommand(activeScope(), lastLocator.kind, lastLocator.resourceId);
    hasUnconfirmed.value = false;
    notice.value = '';
  }

  async function write(path: string, body: object, locator?: { kind: PendingCommandKind; resourceId: string; decision?: 'approve' | 'reject' }) {
    if (busy.value) return;
    busy.value = true;
    failure.value = '';
    notice.value = '';
    const signature = JSON.stringify([path, body]);
    const key = keys.get(signature) ?? crypto.randomUUID();
    keys.set(signature, key);
    const resolvedLocator = locator ?? { kind: 'reimbursement.write' as const, resourceId: options.resourceId?.() || path };
    lastLocator = resolvedLocator;
    const scope = activeScope();
    savePendingCommand(scope, {
      kind: resolvedLocator.kind,
      key,
      resourceId: resolvedLocator.resourceId,
      ...(resolvedLocator.decision ? { decision: resolvedLocator.decision } : {}),
    });
    try {
      if (keys.size > 20) keys.delete(keys.keys().next().value!);
      await $fetch(path, { method: 'POST', headers: { 'Idempotency-Key': key }, body });
      clearPendingCommand(scope, resolvedLocator.kind, resolvedLocator.resourceId);
      hasUnconfirmed.value = false;
      await refresh();
      keys.delete(signature);
    } catch (error) {
      const response = error as { data?: { message?: string } };
      const status = errorStatus(error);
      if (status && status < 500) {
        // Definite server decision (4xx): clear pending marker and refresh on conflicts/expiry.
        clearPendingCommand(scope, resolvedLocator.kind, resolvedLocator.resourceId);
        hasUnconfirmed.value = false;
        keys.delete(signature);
        failure.value = typeof response.data?.message === 'string' ? response.data.message : '操作未通过校验，请核对后重试。';
        if ([409, 410].includes(status)) await refresh().catch(() => {});
      } else {
        // Uncertain outcome (response lost or 5xx): keep locator and verify via read-only refresh.
        hasUnconfirmed.value = true;
        notice.value = '正在核实结果…';
        try {
          await refresh();
          notice.value = '尚未确认上次操作是否已生效，已刷新最新单据状态，请核对上方记录。';
        } catch {
          notice.value = '尚未确认上次操作是否已生效，请稍后核实最新状态。';
        }
      }
    } finally { busy.value = false; }
  }

  function propose(body: ReimbursementAction) {
    return write('/api/actions', body, { kind: 'action.create', resourceId: body.caseId });
  }

  function resolve(action: ApprovalProjection, decision: 'approve' | 'reject') {
    return write(
      `/api/actions/${encodeURIComponent(action.actionId)}/resolve`,
      { decision, payloadHash: action.payloadHash },
      { kind: 'action.resolve', resourceId: action.actionId, decision },
    );
  }

  return { busy, verifying, failure, notice, hasUnconfirmed, checkPending, verify, clearNotice, write, propose, resolve };
}
