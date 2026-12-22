import { ConsultationStartSchema } from '@travelflow/shared/protocol';
import { QUICK_TEXTS } from '@travelflow/ai-core/trip/turn';
import { fail, idempotencyKey, input } from '../../../lib/demo-http';
import { insertRun, writeOnce } from '../../../lib/demo-repository';
import { assertTripRuntimeReady, employeeApi, policyRuntimeConfig, queueTripRun, tripRuntimeConfig } from '../../../lib/demo-runtime';
import { ensureConsultation } from '../../../lib/session-tree';
import { conversationInputs, saveConversationVariant } from '../../../lib/conversation-input';
import { policyScope, policySnapshot } from '../../../lib/policy-store';
import { getRouterParam } from 'h3';

export default employeeApi(async (event, db, scope) => {
  const sessionId = getRouterParam(event, 'id');
  if (!sessionId) fail(404, 'SESSION_NOT_FOUND', '未找到该会话');
  const body = await input(event, ConsultationStartSchema);
  if (body.quick && body.input !== QUICK_TEXTS[body.quick]) fail(422, 'QUICK_TEXT_MISMATCH', '快捷入口与提问内容不一致');
  const config = useRuntimeConfig(event);
  const tripConfig = tripRuntimeConfig(config);
  assertTripRuntimeReady(tripConfig);
  let extras: ReturnType<typeof conversationInputs> | undefined;
  const result = writeOnce(db, scope, 'consultations.start', idempotencyKey(event), { ...body, sessionId }, () => {
    const next = ensureConsultation(db, scope, {
      sessionId,
      sourceBranchId: body.sourceBranchId,
      sourceRunId: body.sourceRunId,
      expectedRevision: body.expectedRevision,
      expectedHeadId: body.expectedHeadId,
      expectedFollowupHeadId: body.expectedFollowupHeadId,
    });
    extras = conversationInputs(db, scope, next.sessionId, next.branchId, body);
    const run = insertRun(db, scope, {
      sessionId: next.sessionId, branchId: next.branchId, expectedHeadId: next.expectedHeadId,
      input: body.input, kind: 'travel',
    }, { mode: tripConfig.mode, policySnapshotId: policySnapshot(db, policyScope(scope))?.id });
    saveConversationVariant(db, run.runId, extras?.variantSource);
    return { run, sessionId: next.sessionId, branchId: next.branchId };
  });
  if (result.created) {
    queueTripRun(db, scope, result.value.run.runId, 1, tripConfig, { ...extras, quick: body.quick, policyConfig: policyRuntimeConfig(config) });
  }
  setResponseStatus(event, 201);
  return { ...result.value.run, sessionId: result.value.sessionId, branchId: result.value.branchId };
});
