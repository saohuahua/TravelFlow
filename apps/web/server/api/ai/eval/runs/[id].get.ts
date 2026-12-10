import { aiApi } from '../../../../lib/ai-access';
import { readEvalRun } from '../../../../lib/ai-eval';
import { resourceId } from '../../../../lib/demo-runtime';

export default aiApi('eval.read', (event, db, scope) => readEvalRun(db, scope, resourceId(event)));
