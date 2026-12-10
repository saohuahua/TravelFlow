import { TripActionResolveSchema } from '@travelflow/shared/trip';
import { fail, idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';
import { publishRunChange, resourceId, signedInApi } from '../../../lib/demo-runtime';
import { resolveTripAction } from '../../../lib/trip-actions';

export default signedInApi(async (event, db, actor) => {
  const id = resourceId(event);
  const body = await input(event, TripActionResolveSchema);
  const { created, value } = writeOnce(db, actor, 'actions.resolve', idempotencyKey(event), { id, ...body },
    () => resolveTripAction(db, actor, id, body));
  if (created) publishRunChange(value.runId);
  if (value.receipt.status === 'expired') fail(410, 'ACTION_EXPIRED', '确认已过期，请重新试算后提交');
  if (value.receipt.status === 'stale') fail(409, 'ACTION_STALE', '行程或试算已更新，请重新试算后提交');
  return value.receipt;
});
