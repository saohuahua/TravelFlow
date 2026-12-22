import { BillImportSchema } from '@travelflow/shared/receipt';
import { suggestBillMatches } from '@travelflow/ai-core/receipt/native-invoice';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { tripDetail, writeOnce } from '../../../lib/demo-repository';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { listReceiptAttachments } from '../../../lib/receipt-files';
import { importPaymentBills, listPaymentBills } from '../../../lib/receipt-ledger';

export default employeeApi(async (event, db, owner) => {
  const tripId = resourceId(event);
  tripDetail(db, owner, tripId);
  const body = await input(event, BillImportSchema);
  const { value } = writeOnce(db, owner, 'bills.import', idempotencyKey(event), { tripId, ...body }, () => {
    const imported = importPaymentBills(db, owner, tripId, body.rawText, body.channel);
    const bills = listPaymentBills(db, owner, tripId);
    const attachments = listReceiptAttachments(db, owner, tripId);
    const suggestions = suggestBillMatches(bills, attachments);
    return { imported, suggestions };
  });
  setResponseStatus(event, 201);
  return value;
});
