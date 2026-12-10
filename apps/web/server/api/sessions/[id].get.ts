import { getQuery } from 'h3';
import { readSessionDetail } from '../../lib/demo-repository';
import { fail } from '../../lib/demo-http';
import { employeeApi, resourceId } from '../../lib/demo-runtime';

export default employeeApi((event, db, scope) => {
  const { branch } = getQuery(event);
  if (branch !== undefined && (typeof branch !== 'string' || !branch || branch.length > 160)) {
    fail(422, 'INVALID_INPUT', '请选择有效的会话分支');
  }
  return readSessionDetail(db, scope, resourceId(event), branch);
});
