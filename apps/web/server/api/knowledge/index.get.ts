import { getQuery } from 'h3';
import { fail } from '../../lib/demo-http';
import { employeeApi } from '../../lib/demo-runtime';
import { searchKnowledge } from '../../lib/knowledge-store';

export default employeeApi((event, db, scope) => {
  const { q } = getQuery(event);
  if (q !== undefined && (typeof q !== 'string' || q.length > 160)) fail(400, 'KNOWLEDGE_QUERY', '检索问题最多 160 字符');
  return searchKnowledge(db, scope, q?.trim() ?? '');
});
