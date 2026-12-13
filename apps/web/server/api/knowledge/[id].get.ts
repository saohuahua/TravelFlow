import { send, setResponseHeader } from 'h3';
import { employeeApi, resourceId } from '../../lib/demo-runtime';
import { knowledgeMimes } from '../../lib/knowledge-files';
import { knowledgeOriginal } from '../../lib/knowledge-store';

export default employeeApi((event, db, scope) => {
  const { name, format, original } = knowledgeOriginal(db, scope, resourceId(event));
  const encoded = encodeURIComponent(name.toWellFormed()).replace(/[!'()*]/g, (char) => '%' + char.charCodeAt(0).toString(16));
  setResponseHeader(event, 'Content-Disposition', "attachment; filename*=UTF-8''" + encoded);
  setResponseHeader(event, 'X-Content-Type-Options', 'nosniff');
  setResponseHeader(event, 'Content-Security-Policy', 'sandbox');
  return send(event, Buffer.from(original), knowledgeMimes[format]);
});
