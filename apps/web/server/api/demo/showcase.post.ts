import { ShowcaseActionSchema } from '@travelflow/shared/protocol';
import { fail, input } from '../../lib/demo-http';
import { signedInApi } from '../../lib/demo-runtime';
import { loadShowcasePack, resetShowcasePack } from '../../lib/demo-showcase';

export default signedInApi(async (event, db, scope) => {
  if (scope.tenantId !== 'lanxu') fail(403, 'SHOWCASE_UNSUPPORTED', '仅澜序科技演示租户支持切换样本剧本');
  const body = await input(event, ShowcaseActionSchema);
  return body.action === 'load' ? loadShowcasePack(db) : resetShowcasePack(db);
});
