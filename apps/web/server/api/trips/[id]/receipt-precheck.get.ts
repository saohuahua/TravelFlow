import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { previewSupplements, readReceiptPrecheck } from '../../../lib/receipt-ledger';

export default employeeApi((event, db, owner) => {
  const tripId = resourceId(event);
  return previewSupplements(db, owner, tripId, readReceiptPrecheck(db, owner, tripId));
});
