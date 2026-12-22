import { TripUpdatesQuerySchema } from '@travelflow/shared/trip-updates';
import { getQuery } from 'h3';
import { fail } from '../../../lib/demo-http';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { readTripUpdates } from '../../../lib/trip-updates';

export default employeeApi(async (event, db, identity) => {
  const tripId = resourceId(event);
  const parsed = TripUpdatesQuerySchema.safeParse(getQuery(event));
  if (!parsed.success) fail(422, 'INVALID_QUERY', '请检查动态查询参数');
  return readTripUpdates(db, identity, tripId, {
    refresh: parsed.data.refresh === '1' || parsed.data.refresh === 'true',
    leadMinutes: parsed.data.leadMinutes,
    channel: parsed.data.channel,
  });
});
