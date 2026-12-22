import { RedOffsetLinkSchema } from '@travelflow/shared/receipt';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { linkRedOffsetReplacement } from '../../../lib/receipt-files';
import { readReceiptPrecheck } from '../../../lib/receipt-ledger';

export default employeeApi(async (event, db, owner) => {
  const tripId = resourceId(event);
  const body = await input(event, RedOffsetLinkSchema);
  const { value } = writeOnce(db, owner, 'receipt.red_offset', idempotencyKey(event), { tripId, ...body }, () => {
    const attachment = linkRedOffsetReplacement(db, owner, tripId, body);
    const precheck = readReceiptPrecheck(db, owner, tripId);
    return { attachment, precheck };
  });
  return value;
});
