import { DecisionSchema } from '@travelflow/shared/trip';
import { explore } from '@travelflow/ai-core/trip/optimize';
import { employeeApi } from '../../lib/demo-runtime';
import { input } from '../../lib/demo-http';

export default employeeApi(async event => {
  const limits = await input(event, DecisionSchema.omit({ context: true, quotes: true, meetingDate: true, extendDays: true }));
  return explore(limits);
});
