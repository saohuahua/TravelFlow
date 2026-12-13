import { setResponseStatus } from 'h3';
import { idempotencyKey } from '../../lib/demo-http';
import { employeeApi } from '../../lib/demo-runtime';
import { parseKnowledgeUpload } from '../../lib/knowledge-files';
import { addKnowledge } from '../../lib/knowledge-store';

export default employeeApi(async (event, db, scope) => {
  const key = idempotencyKey(event);
  const result = addKnowledge(db, scope, key, await parseKnowledgeUpload(event));
  setResponseStatus(event, result.duplicate ? 200 : 201);
  return result;
});
