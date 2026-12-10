import { SandboxRunSchema } from '@travelflow/shared/sandbox';
import { aiApi } from '../../../lib/ai-access';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { runSandbox } from '../../../lib/policy-sandbox';

export default aiApi('sandbox.run', async (event, db, scope) => {
  const run = runSandbox(db, scope, await input(event, SandboxRunSchema), idempotencyKey(event));
  setResponseStatus(event, 201);
  return run;
});
