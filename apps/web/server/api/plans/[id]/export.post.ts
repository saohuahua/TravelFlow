import { getRouterParam, setResponseHeader, setResponseStatus } from 'h3';
import { fail, input } from '../../../lib/demo-http';
import { employeeApi } from '../../../lib/demo-runtime';
import { readPlan } from '../../../lib/plan-store';
import { buildExportView, exportFilename, previewHash, renderPlanDocx, renderPlanIcs, renderPlanPdf } from '../../../lib/plan-export';
import { PlanExportRequestSchema } from '@travelflow/shared/plan';

const ExportSchema = PlanExportRequestSchema;

export default employeeApi(async (event, db, scope) => {
  const id = getRouterParam(event, 'id');
  if (!id || id.length > 160) fail(404, 'PLAN_NOT_FOUND', '未找到该规划草稿');
  const body = await input(event, ExportSchema);
  const plan = readPlan(db, scope, id);
  if (plan.trashedAt) fail(409, 'PLAN_TRASHED', '回收站中的草稿不可导出');
  if (plan.version !== body.expectedVersion) fail(409, 'VERSION_CHANGED', '草稿已更新，请重新预览后再导出');
  const view = buildExportView(plan, { includeFields: body.includeFields ?? [] });
  if (previewHash(view, body.format) !== body.previewHash) {
    fail(409, 'EXPORT_STALE', '草稿或导出内容已变化，请重新预览后再导出');
  }
  const filename = exportFilename(view, body.format);
  const contentTypes = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ics: 'text/calendar; charset=utf-8' } as const;
  const bytes = body.format === 'pdf' ? renderPlanPdf(view)
    : body.format === 'docx' ? renderPlanDocx(view)
      : Buffer.from(renderPlanIcs(plan, { includeFields: body.includeFields ?? [] }).text, 'utf8');
  setResponseStatus(event, 200);
  setResponseHeader(event, 'Content-Type', contentTypes[body.format]);
  setResponseHeader(event, 'Content-Disposition', `attachment; filename="plan-v${plan.version}.${body.format}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  setResponseHeader(event, 'X-Content-Type-Options', 'nosniff');
  return Buffer.from(bytes);
});
