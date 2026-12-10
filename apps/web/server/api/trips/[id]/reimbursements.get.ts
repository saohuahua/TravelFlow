import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { readOwnReimbursement } from '../../../lib/reimbursements';

export default employeeApi((event, db, owner) => readOwnReimbursement(db, owner, resourceId(event)));
