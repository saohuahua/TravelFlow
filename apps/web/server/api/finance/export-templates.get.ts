import { fail } from '../../lib/demo-http';
import { signedInApi } from '../../lib/demo-runtime';
import { listExportTemplates } from '../../lib/tenant-config';

export default signedInApi((_event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'FINANCE_REQUIRED', '当前身份无法读取财务导账模板');
  return { templates: listExportTemplates(db, actor.tenantId) };
});
