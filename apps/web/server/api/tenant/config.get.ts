import { signedInApi } from '../../lib/demo-runtime';
import { listTenantConfigAudit, readTenantConfig } from '../../lib/tenant-config';

export default signedInApi((_event, db, actor) => {
  const config = readTenantConfig(db, actor.tenantId);
  const audit = actor.role === 'finance' ? listTenantConfigAudit(db, actor.tenantId) : [];
  return { config, audit, canEdit: actor.role === 'finance' };
});
