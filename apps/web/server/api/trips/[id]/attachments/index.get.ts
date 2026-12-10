import { employeeApi, resourceId } from '../../../../lib/demo-runtime';
import { listReceiptAttachments } from '../../../../lib/receipt-files';

export default employeeApi((event, db, owner) => ({ items: listReceiptAttachments(db, owner, resourceId(event)) }));
