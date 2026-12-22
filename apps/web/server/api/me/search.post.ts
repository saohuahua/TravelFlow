import { MeSearchSchema } from '@travelflow/shared/tools';
import { employeeApi } from '../../lib/demo-runtime';
import { meSearch } from '../../lib/personal-tools';
import { input } from '../../lib/demo-http';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, MeSearchSchema);
  setHeader(event, 'Cache-Control', 'no-store');
  return meSearch(db, scope, body);
});
