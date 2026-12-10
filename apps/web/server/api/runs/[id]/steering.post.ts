import { TripSteeringSchema } from '@travelflow/shared/trip';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';
import { assertTripRuntimeReady, employeeApi, queueTripRun, resourceId, tripRuntimeConfig } from '../../../lib/demo-runtime';
import { steerTrip } from '../../../lib/trip-steering';

export default employeeApi(async (event, db, scope) => {
  const runId = resourceId(event);
  const body = await input(event, TripSteeringSchema);
  const tripConfig = tripRuntimeConfig(useRuntimeConfig(event));
  assertTripRuntimeReady(tripConfig);
  const result = writeOnce(db, scope, 'runs.steering', idempotencyKey(event), { runId, ...body },
    () => steerTrip(db, scope, runId, body));
  if (result.created) queueTripRun(db, scope, runId, result.value.revision, tripConfig);
  return result.value;
});
