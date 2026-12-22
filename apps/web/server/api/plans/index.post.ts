import { idempotencyKey, input } from '../../lib/demo-http';
import { writeOnce } from '../../lib/demo-repository';
import { employeeApi } from '../../lib/demo-runtime';
import { copyPlan, createPlan } from '../../lib/plan-store';
import { PlanCreateRequestSchema } from '@travelflow/shared/plan';

const BodySchema = PlanCreateRequestSchema;

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, BodySchema);
  const result = writeOnce(db, scope, 'plans.create', idempotencyKey(event), body, () => (
    'copyOf' in body
      ? copyPlan(db, scope, body.copyOf, body.expectedVersion)
      : createPlan(db, scope, body.body)
  ));
  return result.value;
});
