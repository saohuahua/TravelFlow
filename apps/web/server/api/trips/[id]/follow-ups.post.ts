import { getRouterParam } from 'h3';
import { FollowUpEnableSchema } from '@travelflow/shared/concierge';
import { enableReturnReviewTask, isConciergeEnabled } from '../../../lib/concierge/service';
import { fail, idempotencyKey, input } from '../../../lib/demo-http';
import { employeeApi } from '../../../lib/demo-runtime';

export default employeeApi(async (event, db, identity) => {
  if (!isConciergeEnabled()) {
    fail(403, 'CONCIERGE_DISABLED', '当前环境未启用站内定时核票跟进，可使用即时核票与预览。');
  }
  const tripId = getRouterParam(event, 'id');
  if (!tripId || tripId.length > 160) fail(422, 'INVALID_TRIP_ID', '行程编号无效');
  const body = await input(event, FollowUpEnableSchema);
  const key = idempotencyKey(event);
  return enableReturnReviewTask(db, identity, tripId, {
    expectedTripVersion: body.expectedTripVersion,
    strategyVersion: body.strategyVersion,
  }, key);
});
