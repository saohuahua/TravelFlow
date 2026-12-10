import { employeeApi } from '../../lib/demo-runtime';
import { resolveEmployeeAllowances } from '../../lib/policy-store';

export default employeeApi((_event, db, identity) => resolveEmployeeAllowances(db, identity));
