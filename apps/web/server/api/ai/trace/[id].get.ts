import { aiApi } from '../../../lib/ai-access';
import { traceDetail } from '../../../lib/ai-trace';
import { resourceId } from '../../../lib/demo-runtime';

export default aiApi('trace.read', (event, db, scope) => traceDetail(db, scope, resourceId(event)));
