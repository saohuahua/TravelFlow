import { TracePageSchema } from '@travelflow/shared/ai';
import { aiApi } from '../../../../lib/ai-access';
import { traceSessions } from '../../../../lib/ai-trace';
import { fail } from '../../../../lib/demo-http';

export default aiApi('trace.read', (event, db, scope) => {
  const filter = TracePageSchema.safeParse(getQuery(event));
  if (!filter.success) fail(422, 'INVALID_FILTER', '请检查轨迹筛选条件');
  setHeader(event, 'Cache-Control', 'no-store');
  return traceSessions(db, scope, filter.data);
});
