import { getQuery } from 'h3';
import { employeeApi } from '../../lib/demo-runtime';
import { employeeProgress } from '../../lib/employee-progress';
import { fail } from '../../lib/demo-http';

export default employeeApi((event, db, scope) => {
  const { tripId, cursor } = getQuery(event);
  if ((tripId !== undefined && (typeof tripId !== 'string' || !tripId || tripId.length > 160))
    || (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 320))) {
    fail(422, 'INVALID_FILTER', '请检查进度筛选');
  }
  return employeeProgress(db, scope, { tripId, cursor });
});
