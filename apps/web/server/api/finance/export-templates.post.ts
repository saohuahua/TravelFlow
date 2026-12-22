import { ExportTemplateSchema } from '@travelflow/shared/enterprise';
import { fail, idempotencyKey, input } from '../../lib/demo-http';
import { writeOnce } from '../../lib/demo-repository';
import { signedInApi } from '../../lib/demo-runtime';
import { saveExportTemplate } from '../../lib/tenant-config';

export default signedInApi(async (event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'FINANCE_REQUIRED', '当前身份无法保存财务导账模板');
  const body = await input(event, ExportTemplateSchema);
  const { value } = writeOnce(db, actor, 'finance.export_template.save', idempotencyKey(event), body,
    () => saveExportTemplate(db, actor, body));
  return value;
});
