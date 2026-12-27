import { getRouterParam } from 'h3';
import { FollowUpVersionActionSchema } from '@travelflow/shared/concierge';
import { isConciergeEnabled, recheckFollowUpTask } from '../../../lib/concierge/service';
import { fail, idempotencyKey, input } from '../../../lib/demo-http';
import { employeeApi } from '../../../lib/demo-runtime';

export default employeeApi(async (event, db, identity) => {
  if (!isConciergeEnabled()) {
    fail(403, 'CONCIERGE_DISABLED', '当前环境未启用站内定时核票跟进。');
  }
  const taskId = getRouterParam(event, 'id');
  if (!taskId || taskId.length > 160) fail(422, 'INVALID_TASK_ID', '任务编号无效');
  const body = await input(event, FollowUpVersionActionSchema);
  const key = idempotencyKey(event);
  return recheckFollowUpTask(db, identity, taskId, body.expectedVersion, key);
});
