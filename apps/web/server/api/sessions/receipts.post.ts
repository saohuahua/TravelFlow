import { ReceiptConversationSchema } from '@travelflow/shared/protocol';
import { employeeApi, publishRunChange, tripRuntimeConfig } from '../../lib/demo-runtime';
import { fail, idempotencyKey, input } from '../../lib/demo-http';
import { appendRunEvents, completeCheckpoint, insertRun, insertSession, isProtectedSource, readRun, readSessionBranch, writeOnce } from '../../lib/demo-repository';
import { ensureConsultation } from '../../lib/session-tree';
import { readReceiptPrecheck } from '../../lib/receipt-ledger';
import { readOwnReimbursement } from '../../lib/reimbursements';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, ReceiptConversationSchema);
  const config = tripRuntimeConfig(useRuntimeConfig(event));
  const result = writeOnce(db, scope, 'sessions.receipts', idempotencyKey(event), body, () => {
    const review = readReceiptPrecheck(db, scope, body.tripId);
    const ids = [...new Set(body.attachmentIds)];
    const selected = review.attachments.filter(({ id }) => ids.includes(id));
    if (selected.length !== ids.length) fail(404, 'ATTACHMENT_NOT_FOUND', '未找到所选行程的凭证');
    const claim = readOwnReimbursement(db, scope, body.tripId);
    const chosen = body.source ? readSessionBranch(db, scope, body.source.sessionId, body.source.branchId) : insertSession(db, scope, 'travel', body.tripId);
    if (chosen.tripId !== body.tripId || chosen.kind !== 'travel') fail(409, 'TRIP_CHANGED', '请选择绑定该行程的差旅会话');
    if (body.source && chosen.headId !== body.source.expectedHeadId) fail(409, 'HEAD_CHANGED', '会话已经更新，请刷新后再添加');
    const source = chosen.latestRunId && isProtectedSource(db, scope, chosen)
      ? ensureConsultation(db, scope, { sessionId: chosen.id, sourceBranchId: chosen.branchId, sourceRunId: chosen.latestRunId,
        expectedHeadId: chosen.headId, expectedRevision: readRun(db, scope, chosen.latestRunId).snapshot.revision,
        expectedFollowupHeadId: body.source?.expectedFollowupHeadId ?? null })
      : { sessionId: chosen.id, branchId: chosen.branchId, expectedHeadId: chosen.headId };
    const reference = insertRun(db, scope, { ...source, input: `添加 ${ids.length} 份已上传凭证` }, { mode: config.mode });
    const snapshot = readRun(db, scope, reference.runId).snapshot;
    const next = appendRunEvents(db, snapshot, [
      { type: 'ui.block.upsert', payload: { block: {
        id: 'receipt-review', kind: 'receipt_review', revision: 1, schemaVersion: 1, data: {
          tripId: body.tripId, attachmentIds: ids, evidenceVersion: review.version, ...(claim ? { caseId: claim.id } : {}),
          countReady: selected.filter(({ status }) => status === 'ready').length,
          countNeedsReview: selected.filter(({ status }) => status === 'needs_review' || status === 'failed').length,
        },
      } } },
      { type: 'message.completed', payload: { messageId: snapshot.runId + ':reply', text: '凭证已关联到这趟行程。可打开核对金额、日期和票据类型。' } },
      { type: 'run.status', payload: { status: 'succeeded' } },
    ]);
    completeCheckpoint(db, scope, next);
    return { ...reference, sessionId: source.sessionId, branchId: source.branchId };
  });
  publishRunChange(result.value.runId);
  setResponseStatus(event, 201);
  return result.value;
});
