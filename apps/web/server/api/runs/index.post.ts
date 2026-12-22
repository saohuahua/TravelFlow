import { routeInput } from '@travelflow/shared/assistant';
import { RunStartSchema } from '@travelflow/shared/protocol';
import { planQuestion } from '@travelflow/ai-core/policy/retrieval';
import { QUICK_TEXTS } from '@travelflow/ai-core/trip/turn';
import { fail, idempotencyKey, input } from '../../lib/demo-http';
import { insertRun, isConsultationBranch, isProtectedSource, readRun, readSessionBranch, tripDetail, writeOnce } from '../../lib/demo-repository';
import { assertTripRuntimeReady, employeeApi, policyRuntimeConfig, publishRunChange, queueTripRun, queuePolicyRun, tripRuntimeConfig } from '../../lib/demo-runtime';
import { policyScope, policySnapshot } from '../../lib/policy-store';
import { replaceWaitingTripAction } from '../../lib/trip-actions';
import { conversationInputs, saveConversationVariant } from '../../lib/conversation-input';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, RunStartSchema);
  const config = useRuntimeConfig(event);
  const policy = body.kind === 'policy';
  const plan = policy ? planQuestion(body.input) : null;
  const live = config.policyMode === 'live' && Boolean(plan?.topics.length && !plan.invalidDate);
  const tripConfig = tripRuntimeConfig(config);
  if (policy && (body.quick || body.quote || body.continueFrom || body.variantOf)) {
    fail(422, 'TRAVEL_ONLY_PARAM', '制度会话不支持差旅追问参数');
  }
  if (body.quick && body.input !== QUICK_TEXTS[body.quick]) fail(422, 'QUICK_TEXT_MISMATCH', '快捷入口与提问内容不一致');
  if (!policy) {
    if (readSessionBranch(db, scope, body.sessionId, body.branchId).kind !== 'travel') {
      fail(404, 'BRANCH_NOT_FOUND', '未找到该会话分支');
    }
    assertTripRuntimeReady(tripConfig);
  }
  let extras: ReturnType<typeof conversationInputs> | undefined;
  let resumeText: string | undefined;
  let replacedRunId: string | undefined;
  const result = writeOnce(db, scope, 'runs.start', idempotencyKey(event), body, () => {
    if (!policy) {
      const session = readSessionBranch(db, scope, body.sessionId, body.branchId);
      if (session.kind !== 'travel') fail(404, 'BRANCH_NOT_FOUND', '未找到该会话分支');
      if (body.replaceActionId && isConsultationBranch(db, session.branchId)) fail(409, 'CONSULT_ONLY', '请打开原申请处理');
      if (!body.replaceActionId && isProtectedSource(db, scope, session)) {
        fail(409, 'CONSULT_ONLY', '请在保留原申请或试算的情况下继续追问');
      }
      extras = conversationInputs(db, scope, body.sessionId, body.branchId, body);
      if (body.continueFrom) {
        const { runId, revision, tripId } = body.continueFrom;
        const previous = readRun(db, scope, runId).snapshot;
        const missing = previous.blocks.find((block) => block.kind === 'missing_information' && block.data.fields.includes('trip'));
        if (session.headId !== body.expectedHeadId || session.latestRunId !== runId || previous.revision !== revision
          || previous.branchId !== session.branchId || previous.status !== 'succeeded' || missing?.kind !== 'missing_information'
          || !missing.data.candidates?.some(({ id }) => id === tripId) || session.tripId) {
          fail(409, 'HEAD_CHANGED', '行程选择已更新，请重新核对');
        }
        tripDetail(db, scope, tripId);
        db.prepare('UPDATE demo_sessions SET trip_id = ? WHERE id = ? AND tenant_id = ? AND actor_id = ? AND trip_id IS NULL')
          .run(tripId, session.rowId, scope.tenantId, scope.actorId);
        resumeText = previous.messages.find(({ role }) => role === 'user')?.text;
      }
    }
    if (!policy && body.replaceActionId) {
      if (routeInput(body.input) !== 'change') fail(409, 'CONSULT_ONLY', '查询不会撤销待审申请');
      replacedRunId = replaceWaitingTripAction(db, scope, body.sessionId, body.branchId, body.expectedHeadId, body.replaceActionId);
      if (!replacedRunId) fail(409, 'ACTION_CHANGED', '待审申请已更新，请重新核对');
    }
    const ref = insertRun(db, scope, body, {
      mode: policy ? (live && config.policyApiKey && config.policyWorkspace ? 'live' : 'mock') : tripConfig.mode,
      policySnapshotId: policySnapshot(db, policyScope(scope))?.id,
    });
    saveConversationVariant(db, ref.runId, extras?.variantSource);
    return ref;
  });
  if (result.created) {
    if (replacedRunId) publishRunChange(replacedRunId);
    if (policy) queuePolicyRun(db, scope, result.value.runId, { live, apiKey: config.policyApiKey, workspace: config.policyWorkspace });
    else queueTripRun(db, scope, result.value.runId, 1, tripConfig, { ...extras,
      quick: body.quick ?? (Object.keys(QUICK_TEXTS) as (keyof typeof QUICK_TEXTS)[]).find((key) => QUICK_TEXTS[key] === resumeText),
      resumeText, explicitTrial: Boolean(body.replaceActionId), policyConfig: policyRuntimeConfig(config),
    });
  }
  setResponseStatus(event, 201);
  return result.value;
});
