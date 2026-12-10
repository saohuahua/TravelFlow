import { aiApi } from '../../../../lib/ai-access';
import { resourceId } from '../../../../lib/demo-runtime';
import { sandboxRun } from '../../../../lib/policy-sandbox';

export default aiApi('sandbox.read', (event, db, scope) => sandboxRun(db, scope, resourceId(event)));
