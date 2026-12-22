import { PaymentOverrideSchema } from '@travelflow/shared/receipt';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { savePaymentOverride } from '../../../lib/receipt-ledger';

export default employeeApi(async (event, db, owner) => {
  const tripId = resourceId(event);
  const body = await input(event, PaymentOverrideSchema);
  const { value } = writeOnce(db, owner, 'payment_method.update', idempotencyKey(event), { tripId, ...body },
    () => savePaymentOverride(db, owner, tripId, body.eventId, body.paymentMethod));
  return value;
});
