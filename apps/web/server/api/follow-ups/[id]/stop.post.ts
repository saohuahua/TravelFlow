import { getRouterParam } from 'h3';
import { FollowUpVersionActionSchema } from '@travelflow/shared/concierge';
import { stopFollowUpTask } from '../../../lib/concierge/service';
import { fail, idempotencyKey, input } from '../../../lib/demo-http';
import { employeeApi } from '../../../lib/demo-runtime';

export default employeeApi(async (event, db, identity) => {
  const taskId = getRouterParam(event, 'id');
  if (!taskId || taskId.length > 160) fail(422, 'INVALID_TASK_ID', '任务编号无效');
  const body = await input(event, FollowUpVersionActionSchema);
  const key = idempotencyKey(event);
  return stopFollowUpTask(db, identity, taskId, body.expectedVersion, key);
});
