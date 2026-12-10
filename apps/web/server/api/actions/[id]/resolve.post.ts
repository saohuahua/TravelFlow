import { TripActionResolveSchema } from '@travelflow/shared/trip';
import { fail, idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';
import { publishRunChange, resourceId, signedInApi } from '../../../lib/demo-runtime';
import { resolveTripAction } from '../../../lib/trip-actions';
import { resolveReimbursementAction } from '../../../lib/reimbursements';

export default signedInApi(async (event, db, actor) => {
  const id = resourceId(event);
  const body = await input(event, TripActionResolveSchema);
  const { created, value } = writeOnce(db, actor, 'actions.resolve', idempotencyKey(event), { id, ...body },
    () => resolveReimbursementAction(db, actor, id, body) ?? resolveTripAction(db, actor, id, body));
  if (created && 'runId' in value) publishRunChange(value.runId);
  if (value.receipt.status === 'expired') fail(410, 'ACTION_EXPIRED', 'runId' in value
    ? '确认已过期，请重新试算后提交' : '确认已过期，请重新发起报销操作');
  if (value.receipt.status === 'stale') fail(409, 'ACTION_STALE', 'runId' in value
    ? '行程或试算已更新，请重新试算后提交' : '报销单或凭证已更新，请刷新后重新发起操作');
  return value.receipt;
});
