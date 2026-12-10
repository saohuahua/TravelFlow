import { aiApi } from '../../../lib/ai-access';
import { listEvalRuns } from '../../../lib/ai-eval';

export default aiApi('eval.read', (_event, db, scope) => listEvalRuns(db, scope));
