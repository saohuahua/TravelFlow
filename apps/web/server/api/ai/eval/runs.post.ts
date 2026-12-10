import { aiApi } from '../../../lib/ai-access';
import { fail } from '../../../lib/demo-http';

export default aiApi('eval.run', () => fail(501, 'EVAL_PENDING', '评测执行将在切片 6 接入'));
