import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { readReceiptPrecheck } from '../../../lib/receipt-ledger';

export default employeeApi((event, db, owner) => readReceiptPrecheck(db, owner, resourceId(event)));
