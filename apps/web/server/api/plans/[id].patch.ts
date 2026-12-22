import { getRouterParam } from 'h3';
import { fail, idempotencyKey, input } from '../../lib/demo-http';
import { writeOnce } from '../../lib/demo-repository';
import { employeeApi } from '../../lib/demo-runtime';
import { renamePlan, restorePlan, savePlan, trashPlan } from '../../lib/plan-store';
import { PlanPatchSchema } from '@travelflow/shared/plan';

const BodySchema = PlanPatchSchema;

export default employeeApi(async (event, db, scope) => {
  const id = getRouterParam(event, 'id');
  if (!id || id.length > 160) fail(404, 'PLAN_NOT_FOUND', '未找到该规划草稿');
  const body = await input(event, BodySchema);
  const result = writeOnce(db, scope, 'plans.update', idempotencyKey(event), { id, ...body }, () => {
    if ('action' in body) {
      return body.action === 'trash'
        ? trashPlan(db, scope, id, body.expectedVersion)
        : restorePlan(db, scope, id, body.expectedVersion);
    }
    return 'body' in body
      ? savePlan(db, scope, id, body.expectedVersion, body.body)
      : renamePlan(db, scope, id, body.expectedVersion, body.title);
  });
  return result.value;
});
