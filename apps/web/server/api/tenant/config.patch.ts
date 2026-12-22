import { TenantConfigUpdateSchema } from '@travelflow/shared/enterprise';
import { fail, idempotencyKey, input } from '../../lib/demo-http';
import { writeOnce } from '../../lib/demo-repository';
import { signedInApi } from '../../lib/demo-runtime';
import { listTenantConfigAudit, updateTenantConfig } from '../../lib/tenant-config';

export default signedInApi(async (event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'ADMIN_REQUIRED', '仅授权财务管理员可修改企业差标与开票抬头配置');
  const body = await input(event, TenantConfigUpdateSchema);
  const { value } = writeOnce(db, actor, 'tenant.config.update', idempotencyKey(event), body,
    () => updateTenantConfig(db, actor, body));
  return { config: value, audit: listTenantConfigAudit(db, actor.tenantId), canEdit: true };
});
