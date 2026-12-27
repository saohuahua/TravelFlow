import { getRouterParam } from 'h3';
import { readReviewFacts } from '../../../lib/concierge/facts';
import { createConciergeRepository } from '../../../lib/concierge/repository';
import { isConciergeEnabled, toTaskSummary } from '../../../lib/concierge/service';
import { fail } from '../../../lib/demo-http';
import { employeeApi } from '../../../lib/demo-runtime';

export default employeeApi((event, db, identity) => {
  const tripId = getRouterParam(event, 'id');
  if (!tripId || tripId.length > 160) fail(422, 'INVALID_TRIP_ID', '行程编号无效');
  const bundle = readReviewFacts(db, identity, tripId, { manualCheck: true });
  let task;
  try {
    const repo = createConciergeRepository(db);
    const latest = repo.findLatestTaskForTrip(identity.tenantId, identity.actorId, tripId);
    if (latest) task = toTaskSummary(latest);
  } catch {
    task = undefined;
  }
  return {
    ...bundle.card,
    conciergeEnabled: isConciergeEnabled(),
    ...(task ? { task } : {}),
  };
});
