import { RunStartSchema } from '@travelflow/shared/protocol';
import { planQuestion } from '@travelflow/ai-core/policy/retrieval';
import { idempotencyKey, input } from '../../lib/demo-http';
import { insertRun, writeOnce } from '../../lib/demo-repository';
import { employeeApi, queueMockRun, queuePolicyRun } from '../../lib/demo-runtime';
import { policyScope, policySnapshot } from '../../lib/policy-store';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, RunStartSchema);
  const config = useRuntimeConfig(event);
  const policy = body.kind === 'policy';
  const plan = policy ? planQuestion(body.input) : null;
  const live = config.policyMode === 'live' && Boolean(plan?.topics.length && !plan.invalidDate);
  const result = writeOnce(db, scope, 'runs.start', idempotencyKey(event), body, () => insertRun(db, scope, body, {
    mode: live && config.policyApiKey && config.policyWorkspace ? 'live' : 'mock',
    policySnapshotId: policy ? policySnapshot(db, policyScope(scope))?.id : undefined,
  }));
  if (result.created) {
    if (policy) queuePolicyRun(db, scope, result.value.runId, { live, apiKey: config.policyApiKey, workspace: config.policyWorkspace });
    else queueMockRun(db, scope, result.value.runId);
  }
  setResponseStatus(event, 201);
  return result.value;
});
