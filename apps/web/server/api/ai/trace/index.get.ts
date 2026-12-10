import { TraceFilterSchema } from '@travelflow/shared/ai';
import { aiApi } from '../../../lib/ai-access';
import { fail } from '../../../lib/demo-http';
import { traceList } from '../../../lib/ai-trace';

export default aiApi('trace.read', (event, db, scope) => {
  const parsed = TraceFilterSchema.safeParse(getQuery(event));
  if (!parsed.success) fail(422, 'INVALID_FILTER', '请检查筛选条件');
  return { runs: traceList(db, scope, parsed.data) };
});
