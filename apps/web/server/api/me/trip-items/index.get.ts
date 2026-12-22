import { getQuery } from 'h3';
import { employeeApi } from '../../../lib/demo-runtime';
import { listPersonalItems } from '../../../lib/personal-tools';
import { fail } from '../../../lib/demo-http';
import { personalItemKinds } from '@travelflow/shared/tools';

export default employeeApi((event, db, scope) => {
  const { tripId, kind, cursor, limit } = getQuery(event);
  if (typeof tripId !== 'string' || !tripId || tripId.length > 160) fail(422, 'INVALID_FILTER', '请选择要查看的行程');
  if (kind !== undefined && (typeof kind !== 'string' || !personalItemKinds.includes(kind as never))) fail(422, 'INVALID_FILTER', '请检查记录类型');
  if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 320)) fail(422, 'INVALID_FILTER', '请检查分页');
  const parsedLimit = limit === undefined ? undefined : Number(limit);
  if (parsedLimit !== undefined && (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100)) fail(422, 'INVALID_FILTER', '请检查分页大小');
  return listPersonalItems(db, scope, {
    tripId,
    ...(kind ? { kind: kind as never } : {}),
    ...(cursor ? { cursor } : {}),
    ...(parsedLimit ? { limit: parsedLimit } : {}),
  });
});
