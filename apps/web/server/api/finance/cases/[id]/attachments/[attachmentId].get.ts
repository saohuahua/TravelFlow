import { getRouterParam } from 'h3';
import { fail } from '../../../../../lib/demo-http';
import { signedInApi, resourceId } from '../../../../../lib/demo-runtime';
import { sendReceipt } from '../../../../../lib/receipt-files';
import { financeReceiptOwner } from '../../../../../lib/reimbursements';

export default signedInApi((event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'FINANCE_REQUIRED', '当前身份无法访问财务工作台');
  const id = getRouterParam(event, 'attachmentId') ?? '';
  const { owner, tripId } = financeReceiptOwner(db, actor, resourceId(event), id);
  return sendReceipt(event, db, owner, tripId, id);
});
