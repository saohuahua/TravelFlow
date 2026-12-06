import { LoginSchema } from '@travelflow/shared/protocol';
import { api, input } from '../../lib/demo-http';
import { demoLogin } from '../../lib/demo-identity';
import { getDemoDatabase } from '../../lib/demo-runtime';

export default api(async (event) => {
  const db = await getDemoDatabase(event);
  const { accountId } = await input(event, LoginSchema);
  demoLogin(event, db, accountId);
  return sendNoContent(event);
});
