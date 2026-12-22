import { getRouterParam } from 'h3';
import { fail } from '../../lib/demo-http';
import { employeeApi } from '../../lib/demo-runtime';
import { readPlan } from '../../lib/plan-store';

export default employeeApi((event, db, scope) => {
  const id = getRouterParam(event, 'id');
  if (!id || id.length > 160) fail(404, 'PLAN_NOT_FOUND', '未找到该规划草稿');
  return readPlan(db, scope, id);
});
