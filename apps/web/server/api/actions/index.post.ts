import { TripActionCreateSchema } from '@travelflow/shared/trip';
import { idempotencyKey, input } from '../../lib/demo-http';
import { writeOnce } from '../../lib/demo-repository';
import { employeeApi, publishRunChange } from '../../lib/demo-runtime';
import { proposeTripChange } from '../../lib/trip-actions';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, TripActionCreateSchema);
  const result = writeOnce(db, scope, 'actions.create', idempotencyKey(event), body, () => proposeTripChange(db, scope, body));
  if (result.created) publishRunChange(body.runId);
  setResponseStatus(event, 201);
  return result.value;
});
