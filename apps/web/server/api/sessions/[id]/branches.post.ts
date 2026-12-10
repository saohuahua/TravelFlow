import { BranchCreateSchema } from '@travelflow/shared/protocol';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { forkSession } from '../../../lib/session-tree';

export default employeeApi(async (event, db, scope) => {
  const sessionId = resourceId(event);
  const body = await input(event, BranchCreateSchema);
  const result = writeOnce(db, scope, 'sessions.branch', idempotencyKey(event), { sessionId, ...body },
    () => forkSession(db, scope, sessionId, body));
  setResponseStatus(event, 201);
  return result.value;
});
