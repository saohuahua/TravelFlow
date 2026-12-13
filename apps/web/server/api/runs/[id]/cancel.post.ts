import { RunCancelSchema } from '@travelflow/shared/trip';
import { fail, idempotencyKey, input } from '../../../lib/demo-http';
import { appendRunEvents, readRun, writeOnce } from '../../../lib/demo-repository';
import { employeeApi, resourceId, stopRunWork } from '../../../lib/demo-runtime';

export default employeeApi(async (event, db, scope) => {
  const runId = resourceId(event);
  const body = await input(event, RunCancelSchema);
  const result = writeOnce(db, scope, 'runs.cancel', idempotencyKey(event), { runId, ...body }, () => {
    const { snapshot } = readRun(db, scope, runId);
    if (snapshot.mode === 'replay' || snapshot.revision !== body.expectedRevision || snapshot.status !== 'running') {
      fail(409, 'RUN_NOT_ACTIVE', '此版本已结束或已进入确认阶段');
    }
    const next = appendRunEvents(db, snapshot, [{ type: 'run.status', payload: { status: 'cancelled' } }]);
    return { runId, revision: next.revision, status: next.status };
  });
  if (result.created) stopRunWork(runId, result.value.revision);
  return result.value;
});
