import { getRouterParam } from 'h3';
import { ApprovalStepDelegateSchema } from '@travelflow/shared/enterprise';
import { fail, idempotencyKey, input } from '../../../../../lib/demo-http';
import { writeOnce } from '../../../../../lib/demo-repository';
import { signedInApi } from '../../../../../lib/demo-runtime';
import { delegateApprovalStep } from '../../../../../lib/approval-chain';

export default signedInApi(async (event, db, actor) => {
  const actionId = getRouterParam(event, 'actionId');
  const stepId = getRouterParam(event, 'stepId');
  if (!actionId || !stepId) fail(404, 'STEP_NOT_FOUND', '未找到该审批节点');
  const body = await input(event, ApprovalStepDelegateSchema);
  const { value } = writeOnce(db, actor, 'approval.step.delegate', idempotencyKey(event), { actionId, stepId, ...body },
    () => delegateApprovalStep(db, actor, actionId, stepId, body));
  return value;
});
