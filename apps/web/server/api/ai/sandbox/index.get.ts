import { aiApi } from '../../../lib/ai-access';
import { sandboxList } from '../../../lib/policy-sandbox';

export default aiApi('sandbox.read', (_event, db, scope) => sandboxList(db, scope));
