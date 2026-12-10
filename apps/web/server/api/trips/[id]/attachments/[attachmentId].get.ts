import { getRouterParam } from 'h3';
import { employeeApi, resourceId } from '../../../../lib/demo-runtime';
import { sendReceipt } from '../../../../lib/receipt-files';

export default employeeApi(async (event, db, owner) => {
  const id = getRouterParam(event, 'attachmentId') ?? '';
  return sendReceipt(event, db, owner, resourceId(event), id);
});
