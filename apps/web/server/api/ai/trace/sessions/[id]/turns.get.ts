import { TracePageSchema } from '@travelflow/shared/ai';
import { aiApi } from '../../../../../lib/ai-access';
import { traceTurns } from '../../../../../lib/ai-trace';
import { fail } from '../../../../../lib/demo-http';
import { resourceId } from '../../../../../lib/demo-runtime';

export default aiApi('trace.read', (event, db, scope) => {
  const filter = TracePageSchema.safeParse(getQuery(event));
  if (!filter.success) fail(422, 'INVALID_FILTER', '请检查调用轮次筛选条件');
  setHeader(event, 'Cache-Control', 'no-store');
  return traceTurns(db, scope, resourceId(event), filter.data);
});
