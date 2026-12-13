import { EvidenceChangeSchema } from '@travelflow/shared/receipt';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { previewSupplements, changeReceiptEvidence } from '../../../lib/receipt-ledger';

export default employeeApi(async (event, db, owner) => {
  const tripId = resourceId(event);
  const body = await input(event, EvidenceChangeSchema);
  const result = writeOnce(db, owner, 'receipts.evidence', idempotencyKey(event), { tripId, ...body },
    () => changeReceiptEvidence(db, owner, tripId, body)).value;
  return previewSupplements(db, owner, tripId, result);
});
