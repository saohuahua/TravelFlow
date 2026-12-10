import { SandboxInstructionSchema } from '@travelflow/shared/sandbox';
import { aiApi } from '../../../lib/ai-access';
import { input } from '../../../lib/demo-http';
import { sandboxProposal } from '../../../lib/policy-sandbox';

export default aiApi('sandbox.run', async (event, db, scope) =>
  sandboxProposal(db, scope, (await input(event, SandboxInstructionSchema)).instruction));
