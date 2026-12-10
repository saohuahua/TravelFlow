import { fail } from '../../../lib/demo-http';
import { signedInApi } from '../../../lib/demo-runtime';
import { listTripFinanceCases } from '../../../lib/trip-actions';

export default signedInApi((_event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'FINANCE_REQUIRED', '当前身份无法访问财务工作台');
  return listTripFinanceCases(db, actor);
});
