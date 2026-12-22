import { getRouterParam, setResponseStatus } from 'h3';
import { PlanPromoteSchema } from '@travelflow/shared/plan';
import { fail, idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';
import { employeeApi } from '../../../lib/demo-runtime';
import { proposePlanPromote } from '../../../lib/plan-promote';

export default employeeApi(async (event, db, scope) => {
  const id = getRouterParam(event, 'id');
  if (!id || id.length > 160) fail(404, 'PLAN_NOT_FOUND', '未找到该规划草稿');
  const body = await input(event, PlanPromoteSchema);
  const result = writeOnce(db, scope, 'plan.promote', idempotencyKey(event), { planId: id, ...body },
    () => proposePlanPromote(db, scope, id, body));
  setResponseStatus(event, 201);
  return result.value;
});
