import { fail } from '../../lib/demo-http';
import { listSessions } from '../../lib/demo-repository';
import { employeeApi } from '../../lib/demo-runtime';

export default employeeApi((event, db, scope) => {
  const kind = getQuery(event).kind ?? 'travel';
  if (kind !== 'travel' && kind !== 'policy') fail(422, 'INVALID_INPUT', '请选择会话类型');
  return listSessions(db, scope, kind);
});
