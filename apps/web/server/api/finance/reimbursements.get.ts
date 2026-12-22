import { getQuery } from 'h3';
import { FinanceQueueFilter } from '@travelflow/shared/receipt';
import { fail } from '../../lib/demo-http';
import { signedInApi } from '../../lib/demo-runtime';
import { financeReimbursementQueue } from '../../lib/reimbursements';

export default signedInApi((event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'FINANCE_REQUIRED', '当前身份无法访问财务工作台');
  const filter = FinanceQueueFilter.safeParse(getQuery(event));
  if (!filter.success) fail(422, 'INVALID_INPUT', '请选择有效的报销状态');
  return financeReimbursementQueue(db, actor, filter.data.status, filter.data.pool);
});
