import { api } from '../../lib/demo-http';
import { demoLogout } from '../../lib/demo-identity';
import { getDemoDatabase } from '../../lib/demo-runtime';

export default api(async (event) => {
  demoLogout(event, await getDemoDatabase(event));
  return sendNoContent(event);
});
