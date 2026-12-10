import { idempotencyKey } from '../../../../lib/demo-http';
import { tripDetail } from '../../../../lib/demo-repository';
import { employeeApi, resourceId } from '../../../../lib/demo-runtime';
import { addReceiptAttachments, receiptOptions, receiptUpload } from '../../../../lib/receipt-files';

export default employeeApi(async (event, db, owner) => {
  const tripId = resourceId(event);
  const key = idempotencyKey(event);
  tripDetail(db, owner, tripId);
  const files = await receiptUpload(event);
  const items = await addReceiptAttachments(db, owner, tripId, key, receiptOptions(event), files);
  setResponseStatus(event, 201);
  return { items };
});
