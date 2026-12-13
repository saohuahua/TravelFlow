import { routeInput } from '@travelflow/shared/assistant';
import { RunStartSchema } from '@travelflow/shared/protocol';
import { planQuestion } from '@travelflow/ai-core/policy/retrieval';
import { fail, idempotencyKey, input } from '../../lib/demo-http';
import { insertRun, readSessionBranch, writeOnce } from '../../lib/demo-repository';
import { assertTripRuntimeReady, employeeApi, publishRunChange, queueTripRun, queuePolicyRun, tripRuntimeConfig } from '../../lib/demo-runtime';
import { policyScope, policySnapshot } from '../../lib/policy-store';
import { replaceWaitingTripAction } from '../../lib/trip-actions';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, RunStartSchema);
  const config = useRuntimeConfig(event);
  const policy = body.kind === 'policy';
  const plan = policy ? planQuestion(body.input) : null;
  const live = config.policyMode === 'live' && Boolean(plan?.topics.length && !plan.invalidDate);
  const tripConfig = tripRuntimeConfig(config);
  if (!policy) {
    const session = readSessionBranch(db, scope, body.sessionId, body.branchId);
    if (session.branchId !== body.branchId || session.kind !== 'travel') fail(404, 'BRANCH_NOT_FOUND', '未找到该会话分支');
    assertTripRuntimeReady(tripConfig);
  }
  let replacedRunId: string | undefined;
  const result = writeOnce(db, scope, 'runs.start', idempotencyKey(event), body, () => {
    if (!policy && body.replaceActionId) {
      if (routeInput(body.input) !== 'change') fail(409, 'CONSULT_ONLY', '查询不会撤销待审申请');
      replacedRunId = replaceWaitingTripAction(db, scope, body.sessionId, body.branchId, body.expectedHeadId, body.replaceActionId);
      if (!replacedRunId) fail(409, 'ACTION_CHANGED', '待审申请已更新，请重新核对');
    }
    return insertRun(db, scope, body, {
      mode: policy ? (live && config.policyApiKey && config.policyWorkspace ? 'live' : 'mock') : tripConfig.mode,
      policySnapshotId: policySnapshot(db, policyScope(scope))?.id,
    });
  });
  if (result.created) {
    if (replacedRunId) publishRunChange(replacedRunId);
    if (policy) queuePolicyRun(db, scope, result.value.runId, { live, apiKey: config.policyApiKey, workspace: config.policyWorkspace });
    else queueTripRun(db, scope, result.value.runId, 1, tripConfig);
  }
  setResponseStatus(event, 201);
  return result.value;
});
