import { getRouterParam } from 'h3';
import { readFollowUpDetail } from '../../lib/concierge/service';
import { fail } from '../../lib/demo-http';
import { employeeApi } from '../../lib/demo-runtime';

export default employeeApi((event, db, identity) => {
  const taskId = getRouterParam(event, 'id');
  if (!taskId || taskId.length > 160) fail(422, 'INVALID_TASK_ID', '任务编号无效');
  return readFollowUpDetail(db, identity, taskId);
});
