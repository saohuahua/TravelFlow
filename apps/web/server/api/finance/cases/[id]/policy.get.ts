import { getQuery } from 'h3';
import { FinancePolicyAnchorSchema } from '@travelflow/shared/receipt';
import { fail } from '../../../../lib/demo-http';
import { signedInApi, resourceId } from '../../../../lib/demo-runtime';
import { financePolicyAnchor } from '../../../../lib/reimbursements';

export default signedInApi((event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'FINANCE_REQUIRED', '当前身份无法访问财务工作台');
  const input = FinancePolicyAnchorSchema.safeParse(getQuery(event));
  if (!input.success) fail(422, 'INVALID_INPUT', '请选择所引用的制度条款');
  return financePolicyAnchor(db, actor, resourceId(event), input.data.version, input.data.anchor);
});
