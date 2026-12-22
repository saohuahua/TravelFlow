import { AllowanceInputSchema } from '@travelflow/shared/receipt';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { saveAllowanceClaim } from '../../../lib/receipt-ledger';

export default employeeApi(async (event, db, owner) => {
  const tripId = resourceId(event);
  const body = await input(event, AllowanceInputSchema);
  const { value } = writeOnce(db, owner, 'allowance.save', idempotencyKey(event), { tripId, ...body },
    () => saveAllowanceClaim(db, owner, tripId, body));
  return value;
});
