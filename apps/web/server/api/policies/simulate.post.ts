import { PolicySimulationInputSchema } from '@travelflow/shared/policy';
import { input } from '../../lib/demo-http';
import { employeeApi } from '../../lib/demo-runtime';
import { simulatePolicyRule } from '../../lib/policy-store';

export default employeeApi(async (event, db, identity) => {
  const payload = await input(event, PolicySimulationInputSchema);
  return simulatePolicyRule(db, identity, payload);
});
