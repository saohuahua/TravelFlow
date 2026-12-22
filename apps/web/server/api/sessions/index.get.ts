import { fail } from '../../lib/demo-http';
import { listSessions } from '../../lib/demo-repository';
import { employeeApi } from '../../lib/demo-runtime';

export default employeeApi((event, db, scope) => {
  const { kind = 'travel', q, cursor, limit } = getQuery(event);
  if (kind !== 'travel' && kind !== 'policy') fail(422, 'INVALID_INPUT', '请选择会话类型');
  if (q === undefined && cursor === undefined && limit === undefined) return listSessions(db, scope, kind);
  if ((q !== undefined && q !== 'pinned') || (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 320))
    || (limit !== undefined && (typeof limit !== 'string' || !/^\d+$/.test(limit) || +limit < 1 || +limit > 60))) {
    fail(422, 'INVALID_FILTER', '请检查会话筛选');
  }
  return listSessions(db, scope, kind, { pinnedOnly: q === 'pinned', cursor, limit: limit === undefined ? undefined : +limit });
});
