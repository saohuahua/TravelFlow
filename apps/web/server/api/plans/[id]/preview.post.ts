import { getRouterParam } from 'h3';
import { fail, input } from '../../../lib/demo-http';
import { employeeApi } from '../../../lib/demo-runtime';
import { readPlan } from '../../../lib/plan-store';
import { buildExportView, previewHash, renderPlanIcs } from '../../../lib/plan-export';
import { PlanExportSchema } from '@travelflow/shared/plan';

export default employeeApi(async (event, db, scope) => {
  const id = getRouterParam(event, 'id');
  if (!id || id.length > 160) fail(404, 'PLAN_NOT_FOUND', '未找到该规划草稿');
  const body = await input(event, PlanExportSchema);
  const plan = readPlan(db, scope, id);
  if (plan.trashedAt) fail(409, 'PLAN_TRASHED', '回收站中的草稿不可导出');
  if (plan.version !== body.expectedVersion) fail(409, 'VERSION_CHANGED', '草稿已更新，请重新预览');
  const view = buildExportView(plan, { includeFields: body.includeFields ?? [] });
  const hash = previewHash(view, body.format);
  const ics = body.format === 'ics' ? renderPlanIcs(plan, { includeFields: body.includeFields ?? [] }) : null;
  return {
    format: body.format,
    version: plan.version,
    previewHash: hash,
    view,
    ...(ics ? { effective: ics.effective, skipped: ics.skipped } : {}),
  };
});
