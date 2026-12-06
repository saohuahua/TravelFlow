import { SessionCreateSchema } from '@travelflow/shared/protocol';
import { idempotencyKey, input } from '../../lib/demo-http';
import { insertSession, writeOnce } from '../../lib/demo-repository';
import { employeeApi } from '../../lib/demo-runtime';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, SessionCreateSchema);
  const result = writeOnce(db, scope, 'sessions.create', idempotencyKey(event), body, () => insertSession(db, scope, body.kind, body.tripId));
  setResponseStatus(event, 201);
  return result.value;
});
