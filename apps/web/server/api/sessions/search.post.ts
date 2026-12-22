import { SessionSearchSchema } from '@travelflow/shared/protocol';
import { input } from '../../lib/demo-http';
import { listSessions } from '../../lib/demo-repository';
import { employeeApi } from '../../lib/demo-runtime';

export default employeeApi(async (event, db, scope) => {
  const { kind, q, cursor, limit } = await input(event, SessionSearchSchema);
  setHeader(event, 'Cache-Control', 'no-store');
  return listSessions(db, scope, kind, { search: q, cursor, limit });
});
