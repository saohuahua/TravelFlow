import { SandboxConfirmSchema } from '@travelflow/shared/sandbox';
import { aiApi } from '../../../lib/ai-access';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { confirmSandboxDraft } from '../../../lib/policy-sandbox';

export default aiApi('sandbox.run', async (event, db, scope) => {
  const draft = confirmSandboxDraft(db, scope, await input(event, SandboxConfirmSchema), idempotencyKey(event));
  setResponseStatus(event, 201);
  return draft;
});
