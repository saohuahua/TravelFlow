import { aiApi } from '../../../../lib/ai-access';
import { resourceId } from '../../../../lib/demo-runtime';
import { sandboxDraft } from '../../../../lib/policy-sandbox';

export default aiApi('sandbox.read', (event, db, scope) => sandboxDraft(db, scope, resourceId(event)));
