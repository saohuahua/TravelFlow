import { ExportRequestSchema } from '@travelflow/shared/enterprise';
import { setResponseHeader } from 'h3';
import { fail, input } from '../../lib/demo-http';
import { signedInApi } from '../../lib/demo-runtime';
import { loadApprovedExportRows, renderExportCsv, renderExportXlsx } from '../../lib/accounting-export';
import { listExportTemplates } from '../../lib/tenant-config';

export default signedInApi(async (event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'FINANCE_REQUIRED', '当前身份无法导出财务账表');
  const body = await input(event, ExportRequestSchema);
  const templates = listExportTemplates(db, actor.tenantId);
  const template = (body.templateId ? templates.find((t) => t.id === body.templateId) : templates[0]) ?? templates[0]!;
  const format = body.format ?? template.format;
  const rows = loadApprovedExportRows(db, actor, template.accountCodes);
  const dateStamp = new Date().toISOString().slice(0, 10);
  if (format === 'csv') {
    const csv = renderExportCsv(template, rows);
    setResponseHeader(event, 'Content-Type', 'text/csv; charset=utf-8');
    setResponseHeader(event, 'Content-Disposition', `attachment; filename="travelflow-approved-${dateStamp}.csv"`);
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff');
    return csv;
  }
  const xlsx = renderExportXlsx(template, rows);
  setResponseHeader(event, 'Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  setResponseHeader(event, 'Content-Disposition', `attachment; filename="travelflow-approved-${dateStamp}.xlsx"`);
  setResponseHeader(event, 'X-Content-Type-Options', 'nosniff');
  return Buffer.from(xlsx);
});
