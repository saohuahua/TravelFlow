import { getRouterParam } from 'h3';
import { ReceiptRetrySchema } from '@travelflow/shared/receipt';
import { idempotencyKey, input } from '../../../../../lib/demo-http';
import { employeeApi, resourceId } from '../../../../../lib/demo-runtime';
import { receiptOptions, retryReceipt } from '../../../../../lib/receipt-files';

export default employeeApi(async (event, db, owner) => {
  const id = getRouterParam(event, 'attachmentId') ?? '';
  const body = await input(event, ReceiptRetrySchema);
  return retryReceipt(db, owner, resourceId(event), id, body.expectedAttempt, idempotencyKey(event), receiptOptions(event));
});
