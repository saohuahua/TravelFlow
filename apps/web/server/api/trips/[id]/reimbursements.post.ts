import { DraftReimbursementSchema } from '@travelflow/shared/receipt';
import { idempotencyKey, input } from '../../../lib/demo-http';
import { writeOnce } from '../../../lib/demo-repository';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { createReimbursementDraft } from '../../../lib/reimbursements';

export default employeeApi(async (event, db, owner) => {
  const tripId = resourceId(event);
  const body = await input(event, DraftReimbursementSchema);
  const { value } = writeOnce(db, owner, 'reimbursements.draft', idempotencyKey(event), { tripId, ...body },
    () => createReimbursementDraft(db, owner, tripId, body));
  setResponseStatus(event, 201);
  return value;
});
