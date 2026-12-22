import { SmartWalletAssignSchema } from '@travelflow/shared/receipt';
import { idempotencyKey, input } from '../../lib/demo-http';
import { employeeApi } from '../../lib/demo-runtime';
import { receiptOptions } from '../../lib/receipt-files';
import { assignWalletItemsToTrip } from '../../lib/smart-wallet';

export default employeeApi(async (event, db, scope) => {
  const body = await input(event, SmartWalletAssignSchema);
  const items = await assignWalletItemsToTrip(db, scope, receiptOptions(event), body.itemIds, body.tripId, idempotencyKey(event));
  return { items };
});
