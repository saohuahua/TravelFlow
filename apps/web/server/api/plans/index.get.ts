import { getQuery } from 'h3';
import { fail } from '../../lib/demo-http';
import { employeeApi } from '../../lib/demo-runtime';
import { listPlans } from '../../lib/plan-store';

export default employeeApi((event, db, scope) => {
  const { trash, cursor, limit } = getQuery(event);
  if ((trash !== undefined && trash !== '1') || (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 320))
    || (limit !== undefined && (typeof limit !== 'string' || !/^\d+$/.test(limit) || +limit < 1 || +limit > 60))) {
    fail(422, 'INVALID_FILTER', '请检查规划草稿筛选');
  }
  return listPlans(db, scope, { trash: trash === '1', cursor: typeof cursor === 'string' ? cursor : undefined, limit: limit === undefined ? undefined : +limit });
});
