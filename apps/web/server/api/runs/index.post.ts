import { RunStartSchema } from '@travelflow/shared/protocol';
import { idempotencyKey, input } from '../../lib/demo-http';
import { insertRun, writeOnce } from '../../lib/demo-repository';
import { employeeApi, queueMockRun } from '../../lib/demo-runtime';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, RunStartSchema);
  const result = writeOnce(db, scope, 'runs.start', idempotencyKey(event), body, () => insertRun(db, scope, body));
  if (result.created) queueMockRun(db, scope, result.value.runId);
  setResponseStatus(event, 201);
  return result.value;
});
