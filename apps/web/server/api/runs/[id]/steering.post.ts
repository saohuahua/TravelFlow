import { TripSteeringSchema } from '@travelflow/shared/trip';
import { fail, idempotencyKey, input } from '../../../lib/demo-http';
import { isConsultationBranch, readRun, writeOnce } from '../../../lib/demo-repository';
import { assertTripRuntimeReady, employeeApi, policyRuntimeConfig, queueTripRun, resourceId, tripRuntimeConfig } from '../../../lib/demo-runtime';
import { steerTrip } from '../../../lib/trip-steering';

export default employeeApi(async (event, db, scope) => {
  const runId = resourceId(event);
  const body = await input(event, TripSteeringSchema);
  const config = useRuntimeConfig(event);
  const tripConfig = tripRuntimeConfig(config);
  assertTripRuntimeReady(tripConfig);
  const result = writeOnce(db, scope, 'runs.steering', idempotencyKey(event), { runId, ...body },
    () => {
      if (isConsultationBranch(db, readRun(db, scope, runId).snapshot.branchId)) fail(409, 'CONSULT_ONLY', '请打开原试算调整条件');
      return steerTrip(db, scope, runId, body);
    });
  if (result.created) queueTripRun(db, scope, runId, result.value.revision, tripConfig, { policyConfig: policyRuntimeConfig(config) });
  return result.value;
});
