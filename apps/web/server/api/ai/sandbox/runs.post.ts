import { aiApi } from '../../../lib/ai-access';
import { fail } from '../../../lib/demo-http';

export default aiApi('sandbox.run', () => fail(501, 'SANDBOX_PENDING', '规则回放尚未接入'));
