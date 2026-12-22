import { BatchPreReviewSchema } from '@travelflow/shared/receipt';
import { fail, idempotencyKey, input } from '../../lib/demo-http';
import { signedInApi } from '../../lib/demo-runtime';
import { batchPreReviewCases } from '../../lib/reimbursements';
import { transaction } from '../../lib/sqlite';

export default signedInApi(async (event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'FINANCE_REQUIRED', '当前身份无法执行批量初审');
  const key = idempotencyKey(event);
  const body = await input(event, BatchPreReviewSchema);
  return transaction(db, () => batchPreReviewCases(db, actor, key, body));
});
