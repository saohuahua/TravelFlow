import { aiApi } from '../../../lib/ai-access';

export default aiApi('eval.read', () => ({ status: 'pending', runs: [] }));
