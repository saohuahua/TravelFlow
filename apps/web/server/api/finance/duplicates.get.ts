import { fail } from '../../lib/demo-http';
import { signedInApi } from '../../lib/demo-runtime';
import { findDuplicateComparePairs } from '../../lib/reimbursements';

export default signedInApi((event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'FINANCE_REQUIRED', '当前身份无法查看查重举证');
  return { pairs: findDuplicateComparePairs(db, actor) };
});
