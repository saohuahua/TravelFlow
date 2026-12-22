import { getRouterParam } from 'h3';
import { ApprovalStepDecisionSchema } from '@travelflow/shared/enterprise';
import { fail, idempotencyKey, input } from '../../../../../lib/demo-http';
import { writeOnce } from '../../../../../lib/demo-repository';
import { signedInApi } from '../../../../../lib/demo-runtime';
import { decideApprovalStep } from '../../../../../lib/approval-chain';

export default signedInApi(async (event, db, actor) => {
  const actionId = getRouterParam(event, 'actionId');
  const stepId = getRouterParam(event, 'stepId');
  if (!actionId || !stepId) fail(404, 'STEP_NOT_FOUND', '未找到该审批节点');
  const body = await input(event, ApprovalStepDecisionSchema);
  const { value } = writeOnce(db, actor, 'approval.step.decide', idempotencyKey(event), { actionId, stepId, ...body },
    () => decideApprovalStep(db, actor, actionId, stepId, body));
  return value;
});
