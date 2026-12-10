import { UnifiedActionCreateSchema } from '@travelflow/shared/receipt';
import { fail, idempotencyKey, input } from '../../lib/demo-http';
import { writeOnce } from '../../lib/demo-repository';
import { signedInApi, publishRunChange } from '../../lib/demo-runtime';
import { proposeTripChange } from '../../lib/trip-actions';
import { proposeReimbursementAction } from '../../lib/reimbursements';

export default signedInApi(async (event, db, scope) => {
  const body = await input(event, UnifiedActionCreateSchema);
  const result = writeOnce(db, scope, 'actions.create', idempotencyKey(event), body, () => {
    if (body.kind !== 'trip.change') return proposeReimbursementAction(db, scope, body);
    if (scope.role !== 'employee') fail(403, 'EMPLOYEE_REQUIRED', '当前身份无法提交差旅行程变更');
    return proposeTripChange(db, scope, body);
  });
  if (result.created && body.kind === 'trip.change') publishRunChange(body.runId);
  setResponseStatus(event, 201);
  return result.value;
});
